from pathlib import Path
from PIL import Image,ImageDraw
import sys
folder=Path(sys.argv[1])
paths=sorted(folder.glob('*.jpg'))
cols=int(sys.argv[2]) if len(sys.argv)>2 else 4
w,h=360,224
if not paths:sys.exit("No frames yet")
im=Image.new('RGB',(cols*w,((len(paths)+cols-1)//cols)*h),'#102522')
for i,p in enumerate(paths):
    item=Image.open(p);item.thumbnail((w-4,h-17))
    x=i%cols*w;y=i//cols*h
    im.paste(item,(x+(w-item.width)//2,y))
    ImageDraw.Draw(im).text((x+4,y+h-15),p.stem,fill='white')
im.save(folder/'sheet.png')
