#!/usr/bin/env python3
"""Preserve native example chart features unsupported by the XLSX authoring API.

Only chart XML, its theme, chart-sheet packaging and automatic recalculation
settings are changed. Worksheet data, formulas, caches and styles stay intact.
"""
import copy
import posixpath
import re
import sys
import tempfile
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile, ZIP_DEFLATED

NS = {
    'c': 'http://schemas.openxmlformats.org/drawingml/2006/chart',
    'a': 'http://schemas.openxmlformats.org/drawingml/2006/main',
    'm': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
    'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    'xdr': 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing',
    'p': 'http://schemas.openxmlformats.org/package/2006/relationships',
    'ct': 'http://schemas.openxmlformats.org/package/2006/content-types',
}
for prefix, uri in NS.items():
    ET.register_namespace(prefix, uri)


def xml(node):
    return ET.tostring(node, encoding='utf-8', xml_declaration=True)


def resolve_target(part, target):
    return target.lstrip('/') if target.startswith('/') else posixpath.normpath(posixpath.join(posixpath.dirname(part), target))


def apply_style(template, output, date):
    with ZipFile(template) as source, ZipFile(output) as generated:
        files = {name: generated.read(name) for name in generated.namelist()}
        workbook = ET.fromstring(files['xl/workbook.xml'])
        relationships = ET.fromstring(files['xl/_rels/workbook.xml.rels'])
        content = ET.fromstring(files['[Content_Types].xml'])
        rels = {node.get('Id'): node for node in relationships}
        strings = [''.join(item.itertext()) for item in ET.fromstring(files['xl/sharedStrings.xml'])]
        cells = {}
        for sheet in workbook.find('m:sheets', NS):
            part = resolve_target('xl/workbook.xml', rels[sheet.get(f'{{{NS["r"]}}}id')].get('Target'))
            cells[sheet.get('name')] = {}
            for cell in ET.fromstring(files[part]).findall('.//m:sheetData/m:row/m:c', NS):
                value = cell.find('m:v', NS)
                if value is not None:
                    cells[sheet.get('name')][cell.get('r')] = strings[int(value.text)] if cell.get('t') == 's' else value.text

        def referenced_values(formula):
            match = re.fullmatch(r"'([^']+)'!\$?([A-Z]+)\$?(\d+)(?::\$?([A-Z]+)\$?(\d+))?", formula)
            if not match:
                raise ValueError(f'Unexpected chart reference: {formula}')
            sheet, column, start, end_column, end = match.groups()
            if end_column and end_column != column:
                raise ValueError('Expected a single chart data column')
            return [cells[sheet].get(f'{column}{row}') for row in range(int(start), int(end or start) + 1)]

        def populate_cache(reference, numeric):
            formula = reference.find('c:f', NS).text
            cache_tag = 'numCache' if numeric else 'strCache'
            cache = reference.find('c:' + cache_tag, NS)
            if cache is None:
                cache = ET.SubElement(reference, f'{{{NS["c"]}}}{cache_tag}')
            cache.clear()
            if numeric:
                ET.SubElement(cache, f'{{{NS["c"]}}}formatCode').text = '#,##0.0'
            values = referenced_values(formula)
            ET.SubElement(cache, f'{{{NS["c"]}}}ptCount', val=str(len(values)))
            for i, value in enumerate(values):
                if value is None:
                    continue
                if numeric:
                    try:
                        float(value)
                    except ValueError:
                        continue  # A missing measurement must not become a zero bar.
                point = ET.SubElement(cache, f'{{{NS["c"]}}}pt', idx=str(i))
                ET.SubElement(point, f'{{{NS["c"]}}}v').text = value
        styles = {}
        for name in source.namelist():
            if re.search(r'/charts/chart\d+\.xml$', name):
                root = ET.fromstring(source.read(name))
                title = ''.join(root.find('c:chart/c:title', NS).itertext())
                family = 'ML-KEM' if 'ML-KEM' in title else 'ML-DSA'
                styles[family] = root
        for sheet in workbook.find('m:sheets', NS):
            if not sheet.get('name', '').endswith(' library chart'):
                continue
            family = sheet.get('name').split(' library chart')[0]
            prototype_style = styles.get(family, styles.get('ML-DSA'))
            if prototype_style is None:
                raise ValueError(f'Template has no {family} chart style')
            rel = rels[sheet.get(f'{{{NS["r"]}}}id')]
            sheet_path = resolve_target('xl/workbook.xml', rel.get('Target'))
            sheet_rels = posixpath.join(posixpath.dirname(sheet_path), '_rels', posixpath.basename(sheet_path) + '.rels')
            drawing_rel = next(x for x in ET.fromstring(files[sheet_rels]) if x.get('Type').endswith('/drawing'))
            drawing_path = resolve_target(sheet_path, drawing_rel.get('Target'))
            drawing_rels = posixpath.join(posixpath.dirname(drawing_path), '_rels', posixpath.basename(drawing_path) + '.rels')
            chart_rel = next(x for x in ET.fromstring(files[drawing_rels]) if x.get('Type').endswith('/chart'))
            chart_path = resolve_target(drawing_path, chart_rel.get('Target'))
            chart = ET.fromstring(files[chart_path])
            result = copy.deepcopy(prototype_style)
            target = result.find('c:chart/c:plotArea/c:bar3DChart', NS)
            prototypes = target.findall('c:ser', NS)
            for old in prototypes:
                target.remove(old)
            series = chart.findall('c:chart/c:plotArea/c:barChart/c:ser', NS)
            if not series:
                raise ValueError('Generated chart has no data series')
            # Preserve the example palette by library, regardless of CSV order.
            def color_index(item):
                label = ''.join(item.find('c:tx', NS).itertext())
                for text, index in [('OpenSSL (3.', 0), ('OpenSSL (4.', 1), ('AWS-LC', 2), ('IPP Crypto', 3), ('BoringSSL', 4), ('GnuTLS', 5)]:
                    if text in label:
                        return index
                return 5
            for i, item in enumerate(sorted(series, key=color_index)):
                color = color_index(item)
                new = copy.deepcopy(prototypes[min(color, len(prototypes) - 1)])
                new.find('c:idx', NS).set('val', str(i))
                new.find('c:order', NS).set('val', str(i))
                new.find('c:spPr/a:solidFill/a:schemeClr', NS).set('val', f'accent{color + 1}')
                for tag in ['tx', 'cat', 'val']:
                    old = new.find(f'c:{tag}', NS)
                    index = list(new).index(old)
                    new.remove(old)
                    new.insert(index, copy.deepcopy(item.find(f'c:{tag}', NS)))
                value_ref = new.find('c:val/c:numRef', NS)
                populate_cache(value_ref, True)
                populate_cache(new.find('c:cat/c:strRef', NS), False)
                # Keep the legend linked to the formula-generated library header.
                header_formula = re.sub(r'(\$[A-Z]+)\$\d+:\$[A-Z]+\$\d+$', r'\1$5', value_ref.find('c:f', NS).text)
                tx = new.find('c:tx', NS)
                tx.clear()
                title_ref = ET.SubElement(tx, f'{{{NS["c"]}}}strRef')
                ET.SubElement(title_ref, f'{{{NS["c"]}}}f').text = header_formula
                populate_cache(title_ref, False)
                target.insert(2 + i, new)
            title = result.find('c:chart/c:title//a:t', NS)
            title.text = re.sub(r'^ML-(?:KEM|DSA)', family, title.text) + f' — {date}'
            files[chart_path] = xml(result)
            # Native chartsheets use the example's absolute drawing anchor.
            source_drawing = 'xl/drawings/drawing3.xml' if family == 'ML-KEM' else 'xl/drawings/drawing5.xml'
            drawing = ET.fromstring(source.read(source_drawing))
            drawing.find('.//c:chart', NS).set(f'{{{NS["r"]}}}id', chart_rel.get('Id'))
            files[drawing_path] = xml(drawing)
            new_sheet_path = f'xl/chartsheets/{posixpath.basename(sheet_path)}'
            root = ET.Element(f'{{{NS["m"]}}}chartsheet')
            views = ET.SubElement(root, f'{{{NS["m"]}}}sheetViews')
            ET.SubElement(views, f'{{{NS["m"]}}}sheetView', workbookViewId='0')
            ET.SubElement(root, f'{{{NS["m"]}}}drawing', {f'{{{NS["r"]}}}id': drawing_rel.get('Id')})
            files[new_sheet_path] = xml(root)
            files[posixpath.join('xl/chartsheets/_rels', posixpath.basename(sheet_path) + '.rels')] = files.pop(sheet_rels)
            files.pop(sheet_path)
            rel.set('Target', '/' + new_sheet_path)
            rel.set('Type', NS['r'] + '/chartsheet')
            for override in content:
                if override.get('PartName') == '/' + sheet_path:
                    override.set('PartName', '/' + new_sheet_path)
                    override.set('ContentType', 'application/vnd.openxmlformats-officedocument.spreadsheetml.chartsheet+xml')
        files['xl/_rels/workbook.xml.rels'] = xml(relationships)
        calc = workbook.find('m:calcPr', NS)
        if calc is None:
            calc = ET.SubElement(workbook, f'{{{NS["m"]}}}calcPr')
        calc.set('calcMode', 'auto')
        calc.set('fullCalcOnLoad', '1')
        files['xl/workbook.xml'] = xml(workbook)
        files['[Content_Types].xml'] = xml(content)
        files['xl/theme/theme1.xml'] = source.read('xl/theme/theme1.xml')
    with tempfile.NamedTemporaryFile(dir=Path(output).parent, suffix='.xlsx', delete=False) as tmp:
        temp = Path(tmp.name)
    try:
        with ZipFile(temp, 'w', compression=ZIP_DEFLATED) as archive:
            for name, data in files.items():
                archive.writestr(name, data)
        temp.replace(output)
    finally:
        temp.unlink(missing_ok=True)


if __name__ == '__main__':
    apply_style(*sys.argv[1:])
