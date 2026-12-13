import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { SaxesParser } from 'saxes'

const ns='http://schemas.openxmlformats.org/'
const rel=ns+'officeDocument/2006/relationships'
const mime='application/vnd.openxmlformats-officedocument.'
const escapeXml=(s:string)=>s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const relationship=(type:string,target:string)=>'<Relationships xmlns="'+ns+'package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'/'+type+'" Target="'+target+'"/></Relationships>'

function pack(main:string,files:Record<string,[string,string]>){
  const entries:Record<string,Uint8Array>={'_rels/.rels':strToU8(relationship('officeDocument',main))}
  let types='<Types xmlns="'+ns+'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
  for(const [path,[type,xml]] of Object.entries(files)){
    entries[path]=strToU8(xml)
    if(type)types+='<Override PartName="/'+path+'" ContentType="'+mime+type+'+xml"/>'
  }
  entries['[Content_Types].xml']=strToU8(types+'</Types>')
  return zipSync(entries)
}

export function word(text:string){
  const paragraphs=text.split(/\r?\n/).map((line,i)=>{
    const heading=i===0||/^#{1,3} /.test(line)
    const font=heading?'<w:b/><w:color w:val="225F53"/><w:sz w:val="'+(i?28:36)+'"/>':'<w:sz w:val="22"/>'
    return '<w:p><w:pPr><w:spacing w:after="160" w:line="340" w:lineRule="auto"/></w:pPr><w:r><w:rPr>'+font+'</w:rPr><w:t xml:space="preserve">'+escapeXml(line.replace(/^#{1,3} /,''))+'</w:t></w:r></w:p>'
  })
  return pack('word/document.xml',{'word/document.xml':['wordprocessingml.document.main','<w:document xmlns:w="'+ns+'wordprocessingml/2006/main"><w:body>'+paragraphs.join('')+'<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>']})
}

export function excel(rows:unknown){
  if(!Array.isArray(rows)||!rows.length||rows.length>300)throw Error('表格需要 1 至 300 行')
  let count=0
  const data=rows.map((row,i)=>{
    if(!Array.isArray(row)||!row.length||row.length>26)throw Error('每行需要 1 至 26 列')
    count=Math.max(count,row.length)
    const cells=row.map((v,j)=>{
      const cell='<c r="'+String.fromCharCode(65+j)+(i+1)+'"'
      if(typeof v==='number'&&Number.isFinite(v))return cell+'><v>'+v+'</v></c>'
      if(typeof v!=='string')throw Error('单元格仅支持文本或数字')
      return cell+' t="inlineStr"><is><t xml:space="preserve">'+escapeXml(v)+'</t></is></c>'
    })
    return '<row r="'+(i+1)+'">'+cells.join('')+'</row>'
  })
  const sheet=ns+'spreadsheetml/2006/main'
  return pack('xl/workbook.xml',{
    'xl/workbook.xml':['spreadsheetml.sheet.main','<workbook xmlns="'+sheet+'" xmlns:r="'+rel+'"><sheets><sheet name="数据" sheetId="1" r:id="rId1"/></sheets></workbook>'],
    'xl/_rels/workbook.xml.rels':['',relationship('worksheet','worksheets/sheet1.xml')],
    'xl/worksheets/sheet1.xml':['spreadsheetml.worksheet','<worksheet xmlns="'+sheet+'"><cols><col min="1" max="'+count+'" width="24" customWidth="1"/></cols><sheetData>'+data.join('')+'</sheetData><autoFilter ref="A1:'+String.fromCharCode(64+count)+rows.length+'"/></worksheet>']
  })
}

// Extract text only. Never resolve links, run formulas or extract files to disk.
export function officeText(bytes:Uint8Array,doc:boolean){
  const main=doc?'word/document.xml':'xl/worksheets/sheet1.xml'
  const strings='xl/sharedStrings.xml'
  let total=0
  const files=unzipSync(bytes,{filter:entry=>{
    if(entry.name!==main&&(doc||entry.name!==strings))return false
    total+=entry.originalSize
    if(total>8000000)throw Error('文档过大')
    return true
  }})
  if(!files[main])throw Error('不支持的文档')
  const shared:string[]=[]
  let output=''
  for(const path of [strings,main]){
    if(!files[path])continue
    const parser=new SaxesParser()
    let tag='',value='',type='',ref=''
    parser.on('doctype',()=>{throw Error('不支持 DTD')})
    parser.on('opentag',node=>{
      tag=node.name.split(':').pop()!
      if(tag==='si'||tag==='c'){value='';type=node.attributes.t;ref=node.attributes.r}
    })
    parser.on('text',text=>{
      if(doc){if(tag==='t')output+=text}
      else if(tag==='t'||tag==='v')value+=text
    })
    parser.on('closetag',node=>{
      tag=''
      const end=node.name.split(':').pop()
      if(doc){if(end==='p')output+='\n';return}
      if(end==='si')shared.push(value)
      if(end==='c'&&output.length<20000)output+=(ref||'')+':'+(type==='s'?shared[Number(value)]??'':value)+'\t'
      if(end==='row')output+='\n'
    })
    parser.write(strFromU8(files[path])).close()
  }
  return output.trim()
}
