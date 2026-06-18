from __future__ import annotations

from datetime import date
from pathlib import Path
import re

from docx import Document
from docx.enum.section import WD_SECTION_START
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_CELL_VERTICAL_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "TECHNISCHE_RIDER_WINDOWS_SERVER.md"
OUTPUT = ROOT / "Technische_Rider_Windows_Server_TriasWeb.docx"

BLUE = "1F4D78"
BLUE_LIGHT = "E8EEF5"
BLUE_DARK = "0B2545"
GRAY_FILL = "F4F6F9"
GRAY_TEXT = "59636A"
GREEN = "188D54"
BORDER = "D9E2EA"


def set_cell_shading(cell, fill: str) -> None:
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = tc_pr.find(qn("w:shd"))
    if shd is None:
        shd = OxmlElement("w:shd")
        tc_pr.append(shd)
    shd.set(qn("w:fill"), fill)


def set_cell_borders(cell, color: str = BORDER, size: str = "6") -> None:
    tc_pr = cell._tc.get_or_add_tcPr()
    tc_borders = tc_pr.first_child_found_in("w:tcBorders")
    if tc_borders is None:
        tc_borders = OxmlElement("w:tcBorders")
        tc_pr.append(tc_borders)
    for edge in ("top", "left", "bottom", "right"):
        tag = f"w:{edge}"
        element = tc_borders.find(qn(tag))
        if element is None:
            element = OxmlElement(tag)
            tc_borders.append(element)
        element.set(qn("w:val"), "single")
        element.set(qn("w:sz"), size)
        element.set(qn("w:space"), "0")
        element.set(qn("w:color"), color)


def set_table_width(table, width_dxa: int = 9360, indent_dxa: int = 120) -> None:
    tbl_pr = table._tbl.tblPr
    tbl_w = tbl_pr.find(qn("w:tblW"))
    if tbl_w is None:
        tbl_w = OxmlElement("w:tblW")
        tbl_pr.append(tbl_w)
    tbl_w.set(qn("w:w"), str(width_dxa))
    tbl_w.set(qn("w:type"), "dxa")

    tbl_ind = tbl_pr.find(qn("w:tblInd"))
    if tbl_ind is None:
        tbl_ind = OxmlElement("w:tblInd")
        tbl_pr.append(tbl_ind)
    tbl_ind.set(qn("w:w"), str(indent_dxa))
    tbl_ind.set(qn("w:type"), "dxa")


def set_table_cell_margins(table, top=80, start=120, bottom=80, end=120) -> None:
    tbl_pr = table._tbl.tblPr
    margins = tbl_pr.find(qn("w:tblCellMar"))
    if margins is None:
        margins = OxmlElement("w:tblCellMar")
        tbl_pr.append(margins)
    values = {"top": top, "start": start, "bottom": bottom, "end": end}
    for name, value in values.items():
        node = margins.find(qn(f"w:{name}"))
        if node is None:
            node = OxmlElement(f"w:{name}")
            margins.append(node)
        node.set(qn("w:w"), str(value))
        node.set(qn("w:type"), "dxa")


def set_cell_width(cell, width_dxa: int) -> None:
    tc_pr = cell._tc.get_or_add_tcPr()
    tc_w = tc_pr.find(qn("w:tcW"))
    if tc_w is None:
        tc_w = OxmlElement("w:tcW")
        tc_pr.append(tc_w)
    tc_w.set(qn("w:w"), str(width_dxa))
    tc_w.set(qn("w:type"), "dxa")


def set_repeat_table_header(row) -> None:
    tr_pr = row._tr.get_or_add_trPr()
    tbl_header = OxmlElement("w:tblHeader")
    tbl_header.set(qn("w:val"), "true")
    tr_pr.append(tbl_header)


def style_run(run, bold=False, italic=False, color=None, size=None, font="Calibri") -> None:
    run.bold = bold
    run.italic = italic
    run.font.name = font
    run._element.rPr.rFonts.set(qn("w:eastAsia"), font)
    if color:
        run.font.color.rgb = RGBColor.from_string(color)
    if size:
        run.font.size = Pt(size)


def add_rich_text(paragraph, text: str, font_size: float | None = None) -> None:
    pattern = re.compile(r"(`[^`]+`|\*\*[^*]+\*\*)")
    pos = 0
    for match in pattern.finditer(text):
        if match.start() > pos:
            run = paragraph.add_run(text[pos:match.start()])
            style_run(run, size=font_size)
        token = match.group(0)
        if token.startswith("`"):
            run = paragraph.add_run(token[1:-1])
            style_run(run, font="Consolas", size=font_size or 10, color=BLUE_DARK)
        else:
            run = paragraph.add_run(token[2:-2])
            style_run(run, bold=True, size=font_size)
        pos = match.end()
    if pos < len(text):
        run = paragraph.add_run(text[pos:])
        style_run(run, size=font_size)


def add_code_block(doc: Document, lines: list[str]) -> None:
    text = "\n".join(lines)
    table = doc.add_table(rows=1, cols=1)
    table.alignment = WD_TABLE_ALIGNMENT.LEFT
    set_table_width(table)
    set_table_cell_margins(table, top=120, bottom=120, start=160, end=160)
    cell = table.cell(0, 0)
    set_cell_shading(cell, "F7F9FB")
    set_cell_borders(cell, "D5DEE8")
    p = cell.paragraphs[0]
    p.paragraph_format.space_after = Pt(0)
    run = p.add_run(text)
    style_run(run, font="Consolas", size=9.2, color="1B1F23")


def add_callout(doc: Document, title: str, body: str, fill: str = "F2FAF4") -> None:
    table = doc.add_table(rows=1, cols=1)
    table.alignment = WD_TABLE_ALIGNMENT.LEFT
    set_table_width(table)
    set_table_cell_margins(table, top=140, bottom=140, start=180, end=180)
    cell = table.cell(0, 0)
    set_cell_shading(cell, fill)
    set_cell_borders(cell, "CFE8D7")
    p = cell.paragraphs[0]
    p.paragraph_format.space_after = Pt(2)
    r = p.add_run(title)
    style_run(r, bold=True, color=GREEN, size=10.5)
    p2 = cell.add_paragraph()
    p2.paragraph_format.space_after = Pt(0)
    add_rich_text(p2, body, 10.2)


def configure_document(doc: Document) -> None:
    section = doc.sections[0]
    section.top_margin = Inches(0.85)
    section.bottom_margin = Inches(0.75)
    section.left_margin = Inches(0.85)
    section.right_margin = Inches(0.85)
    section.header_distance = Inches(0.45)
    section.footer_distance = Inches(0.45)

    styles = doc.styles
    normal = styles["Normal"]
    normal.font.name = "Calibri"
    normal._element.rPr.rFonts.set(qn("w:eastAsia"), "Calibri")
    normal.font.size = Pt(10.5)
    normal.font.color.rgb = RGBColor.from_string("1F2423")
    normal.paragraph_format.space_after = Pt(5)
    normal.paragraph_format.line_spacing = 1.1

    for style_name, size, color, before, after in [
        ("Heading 1", 16, BLUE, 15, 7),
        ("Heading 2", 13, BLUE, 10, 5),
        ("Heading 3", 11.5, BLUE_DARK, 7, 3),
    ]:
        style = styles[style_name]
        style.font.name = "Calibri"
        style._element.rPr.rFonts.set(qn("w:eastAsia"), "Calibri")
        style.font.size = Pt(size)
        style.font.color.rgb = RGBColor.from_string(color)
        style.font.bold = True
        style.paragraph_format.space_before = Pt(before)
        style.paragraph_format.space_after = Pt(after)
        style.paragraph_format.keep_with_next = True

    footer = section.footer.paragraphs[0]
    footer.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    run = footer.add_run("TriasWeb Incidentdashboard - Technische rider Windows Server")
    style_run(run, size=8.5, color=GRAY_TEXT)


def add_title_page(doc: Document) -> None:
    p = doc.add_paragraph()
    p.paragraph_format.space_after = Pt(6)
    run = p.add_run("TriasWeb Incidentdashboard")
    style_run(run, bold=True, color=BLUE_DARK, size=24)

    p = doc.add_paragraph()
    p.paragraph_format.space_after = Pt(16)
    run = p.add_run("Technische rider voor installatie op Windows Server")
    style_run(run, color=BLUE, size=15)

    add_callout(
        doc,
        "Doel van dit document",
        "Deze rider helpt een beheerder of technisch collega om de app veilig en beheerbaar op een Windows Server te installeren.",
        "F2FAF4",
    )

    table = doc.add_table(rows=5, cols=2)
    table.alignment = WD_TABLE_ALIGNMENT.LEFT
    set_table_width(table)
    set_table_cell_margins(table)
    data = [
        ("Applicatie", "TriasWeb Incidentdashboard"),
        ("Platform", "Windows Server 2019 of nieuwer"),
        ("Runtime", "Node.js LTS"),
        ("Aanbevolen publicatie", "IIS reverse proxy met HTTPS"),
        ("Datum", date.today().strftime("%d-%m-%Y")),
    ]
    for row, (key, value) in zip(table.rows, data):
        for cell in row.cells:
            set_cell_borders(cell)
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
        set_cell_shading(row.cells[0], BLUE_LIGHT)
        set_cell_width(row.cells[0], 2600)
        set_cell_width(row.cells[1], 6760)
        row.cells[0].paragraphs[0].add_run(key).bold = True
        add_rich_text(row.cells[1].paragraphs[0], value)

    doc.add_paragraph()
    p = doc.add_paragraph()
    p.paragraph_format.space_after = Pt(0)
    r = p.add_run("Advies: draai Node.js intern op 127.0.0.1 en publiceer de applicatie via IIS met HTTPS.")
    style_run(r, bold=True, color=GREEN, size=10.5)

    doc.add_section(WD_SECTION_START.NEW_PAGE)


def add_markdown_content(doc: Document, markdown: str) -> None:
    lines = markdown.splitlines()
    in_code = False
    code_lines: list[str] = []
    first_h1_skipped = False

    for raw_line in lines:
        line = raw_line.rstrip()

        if line.startswith("```"):
            if in_code:
                add_code_block(doc, code_lines)
                code_lines = []
                in_code = False
            else:
                in_code = True
            continue

        if in_code:
            code_lines.append(line)
            continue

        if not line.strip():
            continue

        if line.startswith("# "):
            if not first_h1_skipped:
                first_h1_skipped = True
                continue
            doc.add_heading(line[2:].strip(), level=1)
            continue

        if line.startswith("## "):
            doc.add_heading(line[3:].strip(), level=1)
            continue

        if line.startswith("### "):
            doc.add_heading(line[4:].strip(), level=2)
            continue

        if line.startswith("- "):
            p = doc.add_paragraph(style="List Bullet")
            p.paragraph_format.space_after = Pt(3)
            add_rich_text(p, line[2:].strip(), 10.3)
            continue

        if re.match(r"^\d+\. ", line):
            p = doc.add_paragraph(style="List Number")
            p.paragraph_format.space_after = Pt(3)
            add_rich_text(p, re.sub(r"^\d+\. ", "", line), 10.3)
            continue

        p = doc.add_paragraph()
        p.paragraph_format.space_after = Pt(5)
        add_rich_text(p, line.strip(), 10.5)

    if code_lines:
        add_code_block(doc, code_lines)


def set_core_properties(doc: Document) -> None:
    props = doc.core_properties
    props.author = "TriasWeb"
    props.last_modified_by = "TriasWeb"
    props.title = "Technische Rider - Installatie op Windows Server"
    props.subject = "Installatiehandleiding TriasWeb Incidentdashboard"
    props.comments = "Gegenereerd als technische rider zonder persoonsgegevens."


def main() -> None:
    doc = Document()
    configure_document(doc)
    set_core_properties(doc)
    add_title_page(doc)
    source = SOURCE.read_text(encoding="utf-8")
    add_markdown_content(doc, source)
    doc.save(OUTPUT)
    print(OUTPUT)


if __name__ == "__main__":
    main()
