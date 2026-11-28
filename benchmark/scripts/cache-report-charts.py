#!/usr/bin/env python3
"""Fill omitted OOXML numeric chart caches; retain native source references.

Artifact Tool authors all workbook data, formulas and charts. Its scatter export
can omit cached points even when source references are present. Excel's initial
chart display needs these caches; they must match the saved worksheet values.
"""
import math
from pathlib import Path
import posixpath
import re
import sys
import tempfile
from xml.etree import ElementTree as ET
from zipfile import ZipFile


def cache_charts(filename):
    ns = {
        'c': 'http://schemas.openxmlformats.org/drawingml/2006/chart',
        'a': 'http://schemas.openxmlformats.org/drawingml/2006/main',
        's': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
        'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    }
    ET.register_namespace('c', ns['c'])
    ET.register_namespace('a', ns['a'])
    tag = lambda name: f'{{{ns["c"]}}}{name}'
    filename = Path(filename)
    with ZipFile(filename) as source:
        relations = {r.get('Id'): r.get('Target') for r in ET.fromstring(source.read('xl/_rels/workbook.xml.rels'))}
        sheets = {}
        for sheet in ET.fromstring(source.read('xl/workbook.xml')).findall('.//s:sheet', ns):
            target = relations[sheet.get(f'{{{ns["r"]}}}id')]
            location = target.lstrip('/') if target.startswith('/') else posixpath.normpath(posixpath.join('xl', target))
            sheets[sheet.get('name')] = {
                cell.get('r'): cell.findtext('s:v', namespaces=ns)
                for cell in ET.fromstring(source.read(location)).findall('.//s:c', ns)
            }
        updated = {}
        point_count = 0
        for name in source.namelist():
            if not re.search(r'/charts/chart[^/]*\.xml$', name):
                continue
            chart = ET.fromstring(source.read(name))
            for ref in chart.findall('.//c:scatterChart/c:ser/c:xVal/c:numRef', ns) + chart.findall('.//c:scatterChart/c:ser/c:yVal/c:numRef', ns):
                formula = ref.findtext('c:f', namespaces=ns)
                match = re.fullmatch(r"'([^']+)'!\$([A-Z]+)\$(\d+):\$\2\$(\d+)", formula or '')
                if not match:
                    raise ValueError(f'Unsupported chart reference: {formula}')
                sheet, column, start, end = match.groups()
                values = [sheets[sheet][f'{column}{row}'] for row in range(int(start), int(end) + 1)]
                if not values or any(v is None or not math.isfinite(float(v)) for v in values):
                    raise ValueError(f'Missing/non-numeric cached worksheet result: {formula}')
                cache = ref.find('c:numCache', ns)
                fmt = cache.findtext('c:formatCode', default='General', namespaces=ns) if cache is not None else 'General'
                if cache is not None:
                    ref.remove(cache)
                cache = ET.SubElement(ref, tag('numCache'))
                ET.SubElement(cache, tag('formatCode')).text = fmt
                ET.SubElement(cache, tag('ptCount'), {'val': str(len(values))})
                for index, value in enumerate(values):
                    point = ET.SubElement(cache, tag('pt'), {'idx': str(index)})
                    ET.SubElement(point, tag('v')).text = value
                point_count += len(values)
            updated[name] = ET.tostring(chart, encoding='utf-8', xml_declaration=True)
        if not point_count:
            raise ValueError('No numeric scatter-chart references were found')
        with tempfile.NamedTemporaryFile(dir=filename.parent, suffix='.xlsx', delete=False) as temporary:
            temporary_name = Path(temporary.name)
        try:
            with ZipFile(temporary_name, 'w') as destination:
                for item in source.infolist():
                    destination.writestr(item, updated.get(item.filename, source.read(item.filename)))
            temporary_name.replace(filename)
        finally:
            temporary_name.unlink(missing_ok=True)
    print(f'Cached {point_count} numeric chart coordinates; worksheet formulas and chart references preserved.')


if __name__ == '__main__':
    cache_charts(sys.argv[1])
