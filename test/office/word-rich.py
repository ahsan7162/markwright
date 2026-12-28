# Makes word-rich.docx with python-docx: what real documents have besides plain text. `python word-rich.py`
import io, os, struct, zlib, datetime
from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.style import WD_STYLE_TYPE
from docx.enum.table import WD_ALIGN_VERTICAL
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_LINE_SPACING
from docx.opc.constants import RELATIONSHIP_TYPE as RT
from docx.opc.packuri import PackURI
from docx.opc.part import Part
from docx.oxml import parse_xml
from docx.oxml.ns import nsdecls, qn
from docx.shared import Inches, Pt, RGBColor

W14 = 'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"'
WHEN = 'w:author="Ann Lee" w:date="2026-03-04T10:20:00Z"'
x = lambda xml: parse_xml(xml.replace(">", f" {nsdecls('w', 'r', 'm')} {W14}>", 1) if not xml.split(">", 1)[0].endswith("/") else xml.replace("/>", f" {nsdecls('w', 'r', 'm')} {W14}/>", 1))


def png(w, h, rgb):
    raw = b"".join(b"\0" + bytes(rgb) * w for _ in range(h))
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


d = Document()
body = d.element.body
add = lambda xml: body.insert(len(body) - 1, x(xml))  # before the sectPr

# A style of its own, on another one.
note = d.styles.add_style("Side Note", WD_STYLE_TYPE.PARAGRAPH)
note.base_style = d.styles["Normal"]
note.font.italic, note.font.size, note.font.name, note.font.color.rgb = True, Pt(9), "Georgia", RGBColor(0x59, 0x59, 0x59)
note.paragraph_format.left_indent = Inches(0.5)

# A list with levels.
numbering = d.part.numbering_part.element
levels = "".join(f'<w:lvl w:ilvl="{i}"><w:start w:val="1"/><w:numFmt w:val="{f}"/><w:lvlText w:val="{t}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="{720 * (i + 1)}" w:hanging="360"/></w:pPr></w:lvl>' for i, (f, t) in enumerate([("decimal", "%1."), ("lowerLetter", "%2)"), ("lowerRoman", "%1.%3")]))
numbering.insert(0, x(f'<w:abstractNum w:abstractNumId="90"><w:multiLevelType w:val="hybridMultilevel"/>{levels}</w:abstractNum>'))
numbering.append(x('<w:num w:numId="90"><w:abstractNumId w:val="90"/></w:num>'))

d.add_heading("Rich document", 0)
add('<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/><w:docPartUnique/></w:docPartObj></w:sdtPr><w:sdtContent>'
    '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-3" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>First part</w:t></w:r><w:r><w:tab/><w:t>1</w:t></w:r></w:p>'
    '<w:p><w:r><w:t>Second part</w:t></w:r><w:r><w:tab/><w:t>2</w:t></w:r></w:p><w:p><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:sdtContent></w:sdt>')
h = d.add_heading("First part", 1)
h._p.insert(1, x('<w:bookmarkStart w:id="7" w:name="_Ref1"/>'))
h._p.append(x('<w:bookmarkEnd w:id="7"/>'))

p = d.add_paragraph("Plain, ")
r = p.add_run("bold"); r.bold = True
p.add_run(", ")
r = p.add_run("theme colour"); r._r.get_or_add_rPr().append(x('<w:color w:val="4F81BD" w:themeColor="accent1"/>'))
p.add_run(" and ")
link = d.part.relate_to("https://example.com/a?b=1&c=2", RT.HYPERLINK, is_external=True)
p._p.append(x(f'<w:hyperlink r:id="{link}" w:history="1"><w:r><w:rPr><w:color w:val="0000FF"/><w:u w:val="single"/></w:rPr><w:t>a link</w:t></w:r></w:hyperlink>'))
p.add_run(".")

p = d.add_paragraph()
p.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
p.paragraph_format.line_spacing_rule = WD_LINE_SPACING.DOUBLE
p.paragraph_format.first_line_indent = Inches(0.3)
p.paragraph_format.keep_with_next = True
p.paragraph_format.widow_control = True
r = p.add_run("Justified words, two lines apart, with H"); r = p.add_run("2"); r.font.subscript = True; r = p.add_run("O and "); r = p.add_run("CAPS"); r.font.all_caps = True
r._r.get_or_add_rPr().append(x('<w:lang w:val="en-GB"/>'))

d.add_paragraph("Look at the side.", style="Side Note")

# A comment, a tracked change, a field, a footnote.
p = d.add_paragraph("Someone said ")
commented = p.add_run("this part")
p.add_run(" is not clear.")
c = d.add_comment(commented, text="Please explain.", author="Bo Chen", initials="BC")
c._comment_elm.set(qn("w:date"), "2026-02-03T09:00:00Z")
add(f'<w:p><w:r><w:t xml:space="preserve">We </w:t></w:r><w:del w:id="101" {WHEN}><w:r><w:rPr><w:b/></w:rPr><w:delText>will</w:delText></w:r></w:del><w:ins w:id="102" {WHEN}><w:r><w:t>shall</w:t></w:r></w:ins><w:r><w:t xml:space="preserve"> do </w:t></w:r><w:r><w:rPr><w:i/><w:rPrChange w:id="103" {WHEN}><w:rPr/></w:rPrChange></w:rPr><w:t>it</w:t></w:r><w:r><w:t>.</w:t></w:r></w:p>')
add(f'<w:p><w:pPr><w:rPr><w:ins w:id="104" {WHEN}/></w:rPr></w:pPr><w:ins w:id="105" {WHEN}><w:r><w:t>A whole new paragraph.</w:t></w:r></w:ins></w:p>')
add('<w:p><w:r><w:t xml:space="preserve">Written on </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> DATE \\@ "d MMMM yyyy" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>4 March 2026</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r><w:r><w:t xml:space="preserve">, see </w:t></w:r><w:fldSimple w:instr=" REF _Ref1 "><w:r><w:t>First part</w:t></w:r></w:fldSimple><w:r><w:t>, with a note</w:t></w:r><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="1"/></w:r><w:r><w:t>.</w:t></w:r></w:p>')
notes = ''.join(f'<w:footnote w:type="{t}" w:id="{i}"><w:p><w:r><w:{t}/></w:r></w:p></w:footnote>' for t, i in [("separator", -1), ("continuationSeparator", 0)])
part = Part(PackURI("/word/footnotes.xml"), "application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml", f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:footnotes {nsdecls("w")}>{notes}<w:footnote w:id="1"><w:p><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> The first note.</w:t></w:r></w:p></w:footnote></w:footnotes>'.encode(), d.part.package)
d.part.relate_to(part, RT.FOOTNOTES)
add('<w:p><m:oMath><m:f><m:num><m:r><m:t>a</m:t></m:r></m:num><m:den><m:r><m:t>b</m:t></m:r></m:den></m:f></m:oMath></w:p>')
add('<w:p><w:sdt><w:sdtPr><w:id w:val="55"/><w14:checkbox><w14:checked w14:val="0"/><w14:checkedState w14:val="2612" w14:font="MS Gothic"/><w14:uncheckedState w14:val="2610" w14:font="MS Gothic"/></w14:checkbox></w:sdtPr><w:sdtContent><w:r><w:rPr><w:rFonts w:ascii="MS Gothic" w:eastAsia="MS Gothic" w:hAnsi="MS Gothic" w:hint="eastAsia"/></w:rPr><w:t>\u2610</w:t></w:r></w:sdtContent></w:sdt><w:r><w:t xml:space="preserve"> To do</w:t></w:r></w:p>')
add('<w:sdt><w:sdtPr><w:alias w:val="Client"/><w:id w:val="56"/></w:sdtPr><w:sdtContent><w:p><w:r><w:t>Inside a content control.</w:t></w:r></w:p></w:sdtContent></w:sdt>')

d.add_heading("Lists", 2)
for level, text in enumerate(["One", "One a", "One a i"]):
    p = d.add_paragraph(text)
    p._p.get_or_add_pPr().append(x(f'<w:numPr><w:ilvl w:val="{level}"/><w:numId w:val="90"/></w:numPr>'))
p = d.add_paragraph("Two"); p._p.get_or_add_pPr().append(x('<w:numPr><w:ilvl w:val="0"/><w:numId w:val="90"/></w:numPr>'))
for text in ["Dot", "Dot again"]: d.add_paragraph(text, style="List Bullet")

d.add_heading("Tables", 2)
t = d.add_table(rows=4, cols=3); t.style = "Light Grid Accent 1"
for i in range(4):
    for j in range(3): t.cell(i, j).text = f"r{i}c{j}"
wide = t.cell(0, 0).merge(t.cell(0, 1)); wide.text = "wide"
tall = t.cell(1, 2).merge(t.cell(3, 2)); tall.text = "tall"; tall.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
t.cell(2, 0)._tc.get_or_add_tcPr().append(x('<w:shd w:val="clear" w:color="auto" w:fill="FFE699"/>'))
d.add_paragraph("Between the tables.")
add('<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:left w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:right w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="auto"/></w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid>'
    '<w:tr><w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>full</w:t></w:r></w:p></w:tc><w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>row</w:t></w:r></w:p></w:tc></w:tr>'
    '<w:tr><w:trPr><w:gridAfter w:val="1"/><w:wAfter w:w="2000" w:type="dxa"/></w:trPr><w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>short row</w:t></w:r></w:p></w:tc></w:tr></w:tbl>')
d.add_paragraph("After the tables.")

d.add_picture(io.BytesIO(png(120, 60, (47, 85, 151))), width=Inches(1.5))
d.add_page_break()

# Another section, on its side.
s = d.add_section(WD_SECTION.NEW_PAGE)
s.page_width, s.page_height = s.page_height, s.page_width
d.add_heading("Second part", 1)
d.add_paragraph("The end.")

first = d.sections[0]
first.header.paragraphs[0].text = "Company header"
foot = first.footer.paragraphs[0]
foot.add_run("Page ")
foot._p.append(x('<w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple>'))
d.settings.element.find(qn("w:zoom")).set(qn("w:percent"), "100")
d.core_properties.author, d.core_properties.title = "Markwright", "Rich document"
d.core_properties.created = d.core_properties.modified = datetime.datetime(2026, 1, 1)
d.save(os.path.join(os.path.dirname(os.path.abspath(__file__)), "word-rich.docx"))
