# 用辰宇落雁體的部件拼出缺字：祢 祂 禰 袮（OFL 授權，衍生字型另取名稱）
from fontTools.ttLib import TTFont
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.transformPen import TransformPen
f=TTFont('fonts/ChenYuluoyan-Thin.ttf'); gs=f.getGlyphSet(); cm=f.getBestCmap()
def conts(c):
    p=DecomposingRecordingPen(gs); gs[cm[ord(c)]].draw(p); out=[];cur=[]
    for op in p.value:
        cur.append(op)
        if op[0] in('closePath','endPath'): out.append(cur);cur=[]
    return out
def bb(k):
    b=BoundsPen(None)
    for o,a in k: getattr(b,o)(*a)
    return [round(x) for x in b.bounds]
if __name__=='__main__':
    for c in '初被裡補袖': print(c,[(j,bb(q)) for j,q in enumerate(conts(c))])
    # 字: [(來源字, 輪廓編號, 縮放, 右移, 上移)]
    SHI=('神',[5,6],1,0,0)
    G={'祢':[SHI,('你',[0,2],.95,-22,10)],'祂':[SHI,('他',[0,1],.95,-10,20)],'禰':[SHI,('爾',range(6),.86,325,40)],
       '袮':[('補',None,1,0,0),('你',[0,2],.95,12,10)]}
    k=conts('補'); left=[j for j,q in enumerate(k) if bb(q)[2]<470]; G['袮'][0]=('補',left,1,-20,0)
    gl={'.notdef':TTGlyphPen(None).glyph()}; mt={'.notdef':(500,0)}; cmap={}
    for ch,parts in G.items():
        pen=TTGlyphPen(None); xm=0
        for c,ids,s,dx,dy in parts:
            k=conts(c)
            for j in ids:
                t=TransformPen(pen,(s,0,0,s,dx,dy))
                for o,a in k[j]: getattr(t,o)(*a)
                xm=max(xm,bb(k[j])[2]*s+dx)
        n='uni%04X'%ord(ch); gl[n]=pen.glyph(); mt[n]=(round(xm+45),0); cmap[ord(ch)]=n
    fb=FontBuilder(f['head'].unitsPerEm,isTTF=True); fb.setupGlyphOrder(list(gl)); fb.setupCharacterMap(cmap); fb.setupGlyf(gl)
    g=fb.font['glyf']; fb.setupHorizontalMetrics({n:(w,getattr(g[n],'xMin',0) or 0) for n,(w,_) in mt.items()})
    h=f['hhea']; fb.setupHorizontalHeader(ascent=h.ascent,descent=h.descent); o=f['OS/2']
    fb.setupNameTable({'familyName':'Jimmy Hand Extra','styleName':'Regular','copyright':"Derived from a font (c) 2022 Wang, Li-Yu & Liu, Wei-Chen",'licenseDescription':'SIL Open Font License, Version 1.1'})
    fb.setupOS2(sTypoAscender=o.sTypoAscender,sTypoDescender=o.sTypoDescender,usWinAscent=o.usWinAscent,usWinDescent=o.usWinDescent); fb.setupPost()
    fb.save('jx.ttf'); fb.font.flavor='woff2'; fb.save('app/fonts/jimmy-extra.woff2')
