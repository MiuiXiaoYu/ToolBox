from __future__ import annotations

import unittest

from toolbox.formatting import (
    ClipboardPayload,
    NoConvertibleTextError,
    detect_excel_source,
    detect_feishu_bitable_source,
    format_cells,
    format_feishu_payload,
    format_payload,
    parse_html_table,
    parse_table_text,
    render_table,
)


class DetectionTests(unittest.TestCase):
    def test_native_excel_format_is_detected(self) -> None:
        payload = ClipboardPayload(
            text="a\tb",
            format_names=("HTML Format", "Biff8", "Csv"),
            has_image=True,
        )
        reason = detect_excel_source(payload)
        self.assertIsNotNone(reason)
        self.assertIn("Biff8", reason)

    def test_native_format_detection_is_case_insensitive(self) -> None:
        payload = ClipboardPayload(format_names=("biff12",))
        self.assertIsNotNone(detect_excel_source(payload))

    def test_excel_html_is_detected(self) -> None:
        html = (
            '<html><head><meta name=ProgId content=Excel.Sheet>'
            '<meta name=Generator content="Microsoft Excel 16"></head></html>'
        )
        self.assertIsNotNone(detect_excel_source(ClipboardPayload(html=html)))

    def test_generic_html_table_is_not_excel(self) -> None:
        html = "<table><tr><td>hello</td></tr></table>"
        payload = ClipboardPayload(
            text="hello", html=html, format_names=("HTML Format",), has_image=True
        )
        self.assertIsNone(detect_excel_source(payload))

    def test_web_page_mentioning_excel_is_not_detected(self) -> None:
        html = (
            "<html><body><h1>How to use Microsoft Excel</h1>"
            "<table><tr><td>hello</td></tr></table></body></html>"
        )
        payload = ClipboardPayload(text="hello", html=html)
        self.assertIsNone(detect_excel_source(payload))

    def test_feishu_bitable_html_is_detected(self) -> None:
        html = (
            "<table class=\"byte-bitable\" "
            "data-byte-bitable='{\"baseId\":\"x\"}'><tr><td>a</td></tr></table>"
        )
        payload = ClipboardPayload(text="a", html=html)
        self.assertEqual(detect_feishu_bitable_source(payload), "飞书多维表")

    def test_generic_feishu_html_is_not_a_bitable(self) -> None:
        html = "<table><tr><td>普通飞书文档表格</td></tr></table>"
        self.assertIsNone(
            detect_feishu_bitable_source(ClipboardPayload(html=html))
        )

    def test_plain_text_is_not_excel(self) -> None:
        self.assertIsNone(detect_excel_source(ClipboardPayload(text="a\tb")))


class ParsingTests(unittest.TestCase):
    def test_plain_tsv(self) -> None:
        rows = parse_table_text("姓名\t部门\r\n张三\t研发\r\n")
        self.assertEqual(rows, [["姓名", "部门"], ["张三", "研发"]])

    def test_quoted_multiline_cell_from_excel(self) -> None:
        text = '姓名\t备注\r\n张三\t"第一行\n第二行"\r\n李四\t含"引号"\r\n'
        rows = parse_table_text(text)
        self.assertEqual(rows[1], ["张三", "第一行\n第二行"])
        self.assertEqual(rows[2], ["李四", '含"引号"'])

    def test_literal_leading_quotes_are_preserved(self) -> None:
        text = '"Hello"\t"unclosed\ta"b\t普通'
        rows = parse_table_text(text)
        self.assertEqual(rows, [['"Hello"', '"unclosed', 'a"b', "普通"]])

    def test_excel_wraps_cells_containing_tabs(self) -> None:
        rows = parse_table_text('普通\t"a\tb"\r\n下一行\t普通')
        self.assertEqual(rows[0], ["普通", "a\tb"])
        self.assertEqual(rows[1], ["下一行", "普通"])

    def test_trailing_blank_rows_are_removed(self) -> None:
        rows = parse_table_text("a\tb\r\n\r\n\r\n")
        self.assertEqual(rows, [["a", "b"]])

    def test_trailing_empty_cell_is_preserved(self) -> None:
        rows = parse_table_text("a\tb\t\r\nc\td\te\r\n")
        self.assertEqual(rows, [["a", "b", ""], ["c", "d", "e"]])

    def test_internal_blank_row_is_kept(self) -> None:
        rows = parse_table_text("a\tb\r\n\t\r\nc\td")
        self.assertEqual(rows[1], ["", ""])
        self.assertEqual(len(rows), 3)

    def test_html_table_fallback(self) -> None:
        html = (
            "<table><tr><th>A</th><th>B</th></tr>"
            "<tr><td>1</td><td>第一行<br>第二行</td></tr></table>"
        )
        rows = parse_html_table(html)
        self.assertEqual(rows, [["A", "B"], ["1", "第一行\n第二行"]])

    def test_excel_html_preserves_spaces_and_literal_quotes(self) -> None:
        html = (
            "<table><tr>"
            "<td><span style='mso-spacerun:yes'> </span>前后空格"
            "<span style='mso-spacerun:yes'> </span></td>"
            "<td>&quot;Hello&quot;</td>"
            "<td>真<br>\n    换行</td>"
            "</tr></table>"
        )
        rows = parse_html_table(html)
        self.assertEqual(rows, [[" 前后空格 ", '"Hello"', "真\n换行"]])

    def test_excel_html_colspan_occupies_columns(self) -> None:
        html = (
            "<table><tr><td colspan=2>合并</td><td>C</td></tr>"
            "<tr><td>1</td><td>2</td><td>3</td></tr></table>"
        )
        rows = parse_html_table(html)
        self.assertEqual(rows[0], ["合并", "", "C"])

    def test_excel_html_rowspan_keeps_later_columns_aligned(self) -> None:
        html = (
            "<table>"
            "<tr><td colspan=2 rowspan=2>合并区域</td><td>C1</td><td>D1</td></tr>"
            "<tr><td></td><td></td></tr>"
            "<tr><td>A3</td><td>B3</td><td>C3</td><td>D3</td></tr>"
            "</table>"
        )
        rows = parse_html_table(html)
        self.assertEqual(rows[0], ["合并区域", "", "C1", "D1"])
        self.assertEqual(rows[1], ["", "", "", ""])
        self.assertEqual(rows[2], ["A3", "B3", "C3", "D3"])


class RenderingTests(unittest.TestCase):
    def test_tab_output_is_raw_and_readable(self) -> None:
        text = '姓名\t备注\r\n张三\t"第一行\n第二行"\r\n李四\t含"引号"'
        result = format_cells(text, "tab")
        self.assertEqual(
            result.text, '姓名\t备注\r\n张三\t第一行\n第二行\r\n李四\t含"引号"'
        )
        self.assertEqual(result.rows, 3)
        self.assertEqual(result.columns, 2)
        self.assertEqual(result.cell_count, 6)

    def test_comma_output_flattens_cell_newlines(self) -> None:
        result = format_cells('a\tb\nc\t"第一行\n第二行"', "comma")
        self.assertEqual(result.text, "a, b\r\nc, 第一行 第二行")

    def test_space_output(self) -> None:
        result = format_cells("a\tb\nc\td", "space")
        self.assertEqual(result.text, "a  b\r\nc  d")

    def test_short_rows_are_padded(self) -> None:
        result = render_table([["a"], ["b", "c", "d"]], "tab")
        self.assertEqual(result.columns, 3)
        self.assertEqual(result.values, (("a", "", ""), ("b", "c", "d")))

    def test_empty_text_raises(self) -> None:
        with self.assertRaises(NoConvertibleTextError):
            format_cells("  \r\n", "tab")

    def test_payload_prefers_html_for_exact_cells(self) -> None:
        payload = ClipboardPayload(
            text='"literal"\t"quoted\tcell"',
            html="<table><tr><td>literal</td><td>exact cell</td></tr></table>",
            format_names=("Biff8",),
        )
        result = format_payload(payload, "tab")
        self.assertEqual(result.values, (("literal", "exact cell"),))

    def test_payload_can_fall_back_to_text(self) -> None:
        payload = ClipboardPayload(
            text="姓名\t部门\n张三\t研发",
            html="<p>no table here</p>",
            format_names=("Biff8",),
        )
        result = format_payload(payload, "tab")
        self.assertEqual(result.rows, 2)

    def test_payload_can_fall_back_to_html(self) -> None:
        payload = ClipboardPayload(
            text="",
            html="<table><tr><td>A</td><td>B</td></tr></table>",
            format_names=("Biff8",),
        )
        result = format_payload(payload, "tab")
        self.assertEqual(result.text, "A\tB")

    def test_feishu_text_splits_lines_and_tabs_for_excel(self) -> None:
        payload = ClipboardPayload(
            text=(
                "OLSF2521SJ-1\t15\n"
                "OLSF2521SJ-2\t14\n"
                "XNSH1007\t24\n"
            ),
            html="<table class='byte-bitable'><tr><td>ignored</td></tr></table>",
        )
        result = format_feishu_payload(payload)
        self.assertEqual(result.rows, 3)
        self.assertEqual(result.columns, 2)
        self.assertEqual(result.cell_count, 6)
        self.assertEqual(result.text.split("\r\n")[0], "OLSF2521SJ-1\t15")

    def test_feishu_quotes_and_blank_cells_are_preserved(self) -> None:
        payload = ClipboardPayload(
            text='SKU\t"备注"\nA\t\n',
            html="<table class='byte-bitable'></table>",
        )
        result = format_feishu_payload(payload)
        self.assertEqual(result.values, (("SKU", '"备注"'), ("A", "")))

    def test_feishu_blank_separator_rows_are_removed(self) -> None:
        payload = ClipboardPayload(
            text=(
                "TLLU4951621\tOLSF2521SJ-1\t15\n"
                "TLLU4951621\tOLSF2521SJ-2\t14\n"
                "\n"
                "EGSU9684364\tATJ-LSCJ1200-SJ\t95\n"
                "EGSU9684364\tATJ-LSDSG2M-FD\t200\n"
                "\t\t\n"
                "JXLU4695272\tMKCZ33C-1\t30\n"
            ),
            html="<table class='byte-bitable'></table>",
        )
        result = format_feishu_payload(payload)
        self.assertEqual(result.rows, 5)
        self.assertFalse(
            any(all(cell == "" for cell in row) for row in result.values)
        )
        self.assertEqual(result.values[2], ("EGSU9684364", "ATJ-LSCJ1200-SJ", "95"))

    def test_feishu_empty_text_falls_back_to_html(self) -> None:
        payload = ClipboardPayload(
            text="",
            html=(
                "<table class='byte-bitable'><tr><td>甲</td><td>乙</td></tr>"
                "<tr><td>1</td><td>2</td></tr></table>"
            ),
        )
        result = format_feishu_payload(payload)
        self.assertEqual(result.values, (("甲", "乙"), ("1", "2")))


if __name__ == "__main__":
    unittest.main()
