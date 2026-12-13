"""Fixed generic Japanese invoice mapping, word boxes only, no reference or supplier directory."""
import re,unicodedata,statistics
def rows(page):
 words=[]
 for w in page['words']:
  x,y=zip(*w['points'])
  words.append((sum(y)/len(y),min(x),max(y)-min(y),w['content']))
 out=[]
 for cy,x,h,s in sorted(words):
  if not out or abs(cy-out[-1][0])>.52*max(h,out[-1][1]):
   out.append((cy,h,[]))
  out[-1][2].append((x,s))
 return [[str(v).strip() for _,v in sorted(a)] for _,_,a in out]
def parse(pages):
 r=dict.fromkeys(['supplier_name','registration_number','invoice_number','issue_date','due_date','currency','headline_total','subtotal','total'])
 r.update(is_invoice=False,lines=[],tax_rows=[],handwriting=[],unclear_fields=[],page_count_seen=len(pages))
 col=None; headline=False;ints=r'[¥￥]?\s*[▲△−-]?\s*\d[\d,，]*(?:円)?'
 date=r'(?:(?:令和|平成|昭和)?\d{1,4}[年./-]\d{1,2}[月./-]\d{1,2}日?)'
 for pg in pages:
  for cells in rows(pg):
   line=' '.join(cells)
   s=re.sub(r'\s+','',unicodedata.normalize('NFKC',line))
   if '請求書' in s:r.update(is_invoice=True,currency='JPY')
   for field,rx in [('invoice_number',r'請求書番号[:：]?([A-Za-z0-9_\-./]+)'),('registration_number',r'登録番号[:：]?(T\d{13})'),('issue_date',r'発行日[:：]?('+date+')'),('due_date',r'(?:支払期日|支払期限)[:：]?('+date+')')]:
    m=re.search(rx,s)
    if m and not r[field]:r[field]=m.group(1)
   for c in cells:
    if '御中' not in s and re.search('株式会社|有限会社|合同会社|製作所|商店|工業',c) and not re.match('TEL|〒|銀行',c) and not r['supplier_name']:
     r['supplier_name']=c
   if re.search('(?:品名|摘要|明細|商品名)',s) and '金額' in s and ('数量' in s or '単価' in s):
    col='税率' in s;continue
   if '請求金額' in s:headline=True
   if headline:
    a=re.search(ints,s[s.index('請求金額')+4:] if '請求金額' in s else s)
    if a:r['headline_total']=a[0].strip();headline=False
   if '小計' in s:
    col=None;m=re.search(ints,s.split('小計',1)[1])
    if m:r['subtotal']=m[0].strip()
    continue
   if '消費税' in s:
    m=re.search(r'消費税(?:額)?[:(]?(\d+%)[(]?対象[:：]?('+ints+r')[)]('+ints+r')',s)
    if m:r['tax_rows'].append(dict(zip(['rate','base','tax'],m.groups())))
    continue
   if '合計' in s:
    m=re.search(ints,s.split('合計',1)[1])
    if m:r['total']=m[0].strip()
    continue
   if col is None or len(cells)<2:continue
   a=list(cells)
   if not re.fullmatch(ints,a[-1]):continue
   amount=a.pop()
   if a and a[-1] in ['△','▲','-','−']:amount=a.pop()+' '+amount
   rate=a.pop() if a and re.fullmatch(r'\d+[%％]',a[-1]) else None
   price=a.pop() if len(a)>1 and re.fullmatch(ints,a[-1]) else None
   unit=a.pop() if len(a)>1 and not re.search('[0-9]',a[-1]) and len(a[-1])<6 else None
   qty=a.pop() if len(a)>1 and re.fullmatch(ints,a[-1]) else None
   if a:r['lines'].append(dict(description=' '.join(a),quantity=qty,unit=unit,unit_price=price,tax_rate=rate,amount=amount))
 for k in ['supplier_name','invoice_number','issue_date','due_date','subtotal','total','lines','tax_rows']:
  if not r[k]:r['unclear_fields'].append({'field':k,'note':'Insufficient mapped OCR evidence'})
 return r
