import io, sys, struct, zlib, copy
from pptx import Presentation
from pptx.util import Inches, Pt, Emu
from pptx.dml.color import RGBColor
from pptx.enum.dml import MSO_THEME_COLOR
from pptx.enum.shapes import MSO_SHAPE, MSO_CONNECTOR
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.chart.data import CategoryChartData, XyChartData
from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION
from pptx.oxml import parse_xml
from pptx.oxml.ns import qn
from lxml import etree
NS='xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
def png(w,h,f):
    raw=b''.join(b'\0'+b''.join(bytes(f(x,y)) for x in range(w)) for y in range(h))
    ch=lambda t,d: struct.pack('>I',len(d))+t+d+struct.pack('>I',zlib.crc32(t+d))
    return b'\x89PNG\r\n\x1a\n'+ch(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0))+ch(b'IDAT',zlib.compress(raw))+ch(b'IEND',b'')
pic=png(80,60,lambda x,y:(x*3,y*4,120) if (x//10+y//10)%2 else (240,240,240))
p=Presentation(); p.slide_width=Inches(13.333); p.slide_height=Inches(7.5)
L=p.slide_layouts
s=p.slides.add_slide(L[0]); s.shapes.title.text='Quarterly review'; s.placeholders[1].text='All teams'
s.notes_slide.notes_text_frame.text='Welcome everybody.\nThen the plan.'
# 2 bullets, links
s2=p.slides.add_slide(L[1]); s2.shapes.title.text='Agenda'
tf=s2.placeholders[1].text_frame; tf.text='First point'
for t,l in (('Below the first',1),('Deeper',2),('Second point',0)):
    q=tf.add_paragraph(); q.text=t; q.level=l
q=tf.add_paragraph(); r=q.add_run(); r.text='Bold '; r.font.bold=True; r=q.add_run(); r.text='and red'; r.font.color.rgb=RGBColor(0xC0,0,0); r=q.add_run(); r.text=' and a link'; r.hyperlink.address='https://example.com/a?b=1&c=2'
r._r.get_or_add_rPr().set('kumimoji','1')
tb=s2.shapes.add_textbox(Inches(9),Inches(5),Inches(3.5),Inches(1.5)); tf=tb.text_frame; tf.word_wrap=True
for i,t in enumerate(('One','Two','Three')):
    q=tf.paragraphs[0] if i==0 else tf.add_paragraph(); q.text=t
    pPr=q._p.get_or_add_pPr(); pPr.set('marL','342900'); pPr.set('indent','-342900'); pPr.append(parse_xml(f'<a:buFont {NS} typeface="+mj-lt"/>')); pPr.append(parse_xml(f'<a:buAutoNum {NS} type="arabicPeriod"/>'))
# 3 shapes
s3=p.slides.add_slide(L[6])
a=s3.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE,Inches(.5),Inches(.5),Inches(3),Inches(1.5)); a.text='Theme colour'; a.fill.solid(); a.fill.fore_color.theme_color=MSO_THEME_COLOR.ACCENT_2; a.fill.fore_color.brightness=.4
b=s3.shapes.add_shape(MSO_SHAPE.OVAL,Inches(5),Inches(.5),Inches(3),Inches(1.5)); b.text='Gradient'; b.fill.gradient(); b.fill.gradient_angle=45; b.rotation=15
c=s3.shapes.add_connector(MSO_CONNECTOR.STRAIGHT,0,0,Inches(1),Inches(1)); c.begin_connect(a,3); c.end_connect(b,2); c.line.width=Pt(3)
e=s3.shapes.add_connector(MSO_CONNECTOR.ELBOW,Inches(1),Inches(3),Inches(4),Inches(4)); e.line.color.rgb=RGBColor(0,128,0)
g=s3.shapes.add_group_shape(); 
for i in range(3):
    x=g.shapes.add_shape((MSO_SHAPE.RECTANGLE,MSO_SHAPE.CHEVRON,MSO_SHAPE.STAR_5_POINT)[i],Inches(1+i*1.6),Inches(4.5),Inches(1.4),Inches(1.4)); x.text='G%d'%(i+1)
inner=g.shapes.add_group_shape(); inner.shapes.add_shape(MSO_SHAPE.HEXAGON,Inches(6),Inches(4.5),Inches(1),Inches(1)); inner.shapes.add_shape(MSO_SHAPE.CLOUD,Inches(7.2),Inches(4.5),Inches(1),Inches(1))
im=s3.shapes.add_picture(io.BytesIO(pic),Inches(9),Inches(.5),Inches(3),Inches(2)); im.crop_left=.25; im.crop_top=.1; im._element.nvPicPr.cNvPr.set('descr','Squares')
fb=s3.shapes.build_freeform(Inches(9),Inches(4)); fb.add_line_segments([(Inches(11),Inches(4)),(Inches(12),Inches(6)),(Inches(9.5),Inches(6.5))]); ff=fb.convert_to_shape(); ff.name='Freeform'
# 4 table merged
s4=p.slides.add_slide(L[5]); s4.shapes.title.text='Numbers'
t=s4.shapes.add_table(4,4,Inches(1),Inches(2),Inches(9),Inches(2.4)).table
for i in range(4):
    for j in range(4): t.cell(i,j).text='R%dC%d'%(i+1,j+1)
t.cell(1,1).merge(t.cell(2,2)); t.cell(0,0).fill.solid(); t.cell(0,0).fill.fore_color.rgb=RGBColor(0,0x66,0x33)
# 5 charts
s5=p.slides.add_slide(L[6]); cd=CategoryChartData(number_format='#,##0'); cd.categories=['Jan','Feb','Mar','Apr']; cd.add_series('North',(1200,1500,900,2000)); cd.add_series('South',(800,None,1100,700))
kinds=[XL_CHART_TYPE.COLUMN_CLUSTERED,XL_CHART_TYPE.BAR_STACKED,XL_CHART_TYPE.LINE_MARKERS,XL_CHART_TYPE.PIE,XL_CHART_TYPE.DOUGHNUT,XL_CHART_TYPE.AREA_STACKED]
for i,k in enumerate(kinds):
    ch=s5.shapes.add_chart(k,Inches(.3+(i%3)*4.3),Inches(.3+(i//3)*3.6),Inches(4.1),Inches(3.3),cd).chart
    ch.has_legend=True; ch.legend.position=[XL_LEGEND_POSITION.BOTTOM,XL_LEGEND_POSITION.RIGHT][i%2]; ch.legend.include_in_layout=False
    if i%2==0: ch.has_title=True; ch.chart_title.text_frame.text='Chart %d'%(i+1)
# 6 hidden, with background, jump link, animation, old-form object
s6=p.slides.add_slide(L[5]); s6.shapes.title.text='Hidden one'; s6._element.set('show','0')
s6.background.fill.solid(); s6.background.fill.fore_color.rgb=RGBColor(0x20,0x30,0x50)
j=s6.shapes.add_shape(MSO_SHAPE.RIGHT_ARROW,Inches(1),Inches(3),Inches(3),Inches(1)); j.text='To the agenda'; j.click_action.target_slide=s2; j.name='Jump'
xy=XyChartData(); se=xy.add_series('Points'); [se.add_data_point(x,y) for x,y in ((1,2),(2,5),(3,3.5))]
s6.shapes.add_chart(XL_CHART_TYPE.XY_SCATTER,Inches(6),Inches(3),Inches(5),Inches(3.5),xy)
sid=j.shape_id
s6._element.append(parse_xml(f'''<p:timing {NS}><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst><p:par><p:cTn id="3" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="4" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="5" presetID="1" presetClass="entr" presetSubtype="0" fill="hold" grpId="0" nodeType="clickEffect"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst><p:set><p:cBhvr><p:cTn id="6" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid="{sid}"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst><p:bldLst><p:bldP spid="{sid}" grpId="0" animBg="1"/></p:bldLst></p:timing>'''))
tree=s6.shapes._spTree
rid,_=None,None
im6=s6.shapes.add_picture(io.BytesIO(pic),Inches(1),Inches(5),Inches(2),Inches(1.5))
alt=etree.fromstring(f'''<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" {NS}><mc:Choice xmlns:aink="http://schemas.microsoft.com/office/drawing/2016/ink" Requires="p14 aink" xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"><p:contentPart p14:bwMode="auto" r:id="{im6._element.blipFill.blip.rEmbed}"><p14:nvContentPartPr><p14:cNvPr id="99" name="Ink 98"/><p14:cNvContentPartPr/><p14:nvPr/></p14:nvContentPartPr><p14:xfrm><a:off x="914400" y="4572000"/><a:ext cx="1828800" cy="1371600"/></p14:xfrm></p:contentPart></mc:Choice><mc:Fallback/></mc:AlternateContent>''')
fb=copy.deepcopy(im6._element); fb.nvPicPr.cNvPr.set('id','99'); fb.nvPicPr.cNvPr.set('name','Ink 98'); alt[1].append(fb); tree.remove(im6._element); tree.append(alt)
# sections, custom show
ids=[x.get('id') for x in p.part._element.sldIdLst]; rids=[x.get(qn('r:id')) for x in p.part._element.sldIdLst]
P14='http://schemas.microsoft.com/office/powerpoint/2010/main'
sec=lambda n,g,l: f'<p14:section name="{n}" id="{{{g}}}"><p14:sldIdLst>'+''.join(f'<p14:sldId id="{i}"/>' for i in l)+'</p14:sldIdLst></p14:section>'
el=p.part._element
show=parse_xml(f'<p:custShowLst {NS}><p:custShow name="Short" id="0"><p:sldLst><p:sld r:id="{rids[0]}"/><p:sld r:id="{rids[2]}"/></p:sldLst></p:custShow></p:custShowLst>')
el.find(qn('p:defaultTextStyle')).addprevious(show)
el.append(parse_xml(f'<p:extLst {NS}><p:ext uri="{{521415D9-36F7-43E2-AB2F-B90AF26B5E84}}"><p14:sectionLst xmlns:p14="{P14}">{sec("Start","AAAAAAAA-0000-4000-8000-000000000001",ids[:3])}{sec("Data","AAAAAAAA-0000-4000-8000-000000000002",ids[3:])}</p14:sectionLst></p:ext></p:extLst>'))
p.save(sys.argv[1])
