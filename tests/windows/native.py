import ctypes as c,ctypes.wintypes as w,sys,time,os
from pathlib import Path
from PIL import Image
u=c.windll.user32;g=c.windll.gdi32;u.SetProcessDPIAware()
pid=int(sys.argv[1]);action=sys.argv[2];out=Path(sys.argv[3]).resolve()
cb=c.WINFUNCTYPE(w.BOOL,w.HWND,w.LPARAM)
for name,restype,argtypes in [('GetWindowDC',w.HDC,[w.HWND]),('ReleaseDC',c.c_int,[w.HWND,w.HDC]),('GetDlgItem',w.HWND,[w.HWND,c.c_int]),('PrintWindow',w.BOOL,[w.HWND,w.HDC,w.UINT]),('SendMessageW',w.LPARAM,[w.HWND,w.UINT,w.WPARAM,w.LPARAM]),('PostMessageW',w.BOOL,[w.HWND,w.UINT,w.WPARAM,w.LPARAM])]:
 f=getattr(u,name);f.restype=restype;f.argtypes=argtypes
for name,restype,argtypes in [('CreateCompatibleDC',w.HDC,[w.HDC]),('CreateCompatibleBitmap',w.HANDLE,[w.HDC,c.c_int,c.c_int]),('SelectObject',w.HANDLE,[w.HDC,w.HANDLE]),('GetBitmapBits',c.c_int,[w.HANDLE,c.c_long,c.c_void_p]),('DeleteObject',w.BOOL,[w.HANDLE]),('DeleteDC',w.BOOL,[w.HDC])]:
 f=getattr(g,name);f.restype=restype;f.argtypes=argtypes
def desc(h):
 name=c.create_unicode_buffer(256);cl=c.create_unicode_buffer(128);u.GetWindowTextW(h,name,256);u.GetClassNameW(h,cl,128);return (cl.value,name.value)
def owned(h):
 v=w.DWORD();u.GetWindowThreadProcessId(h,c.byref(v));return v.value==pid
def enum(parent=None):
 result=[]
 @cb
 def add(h,p):
  if owned(h) and u.IsWindowVisible(h):result.append(h)
  return 1
 if parent:u.EnumChildWindows(parent,add,0)
 else:u.EnumWindows(add,0)
 return result
def wait(predicate):
 for _ in range(135):
  for handle in enum():
   if predicate(*desc(handle)):return handle
  time.sleep(.08)
 raise RuntimeError('Window not found '+str([desc(h) for h in enum()]))
def capture(wnd):
 r=w.RECT();u.GetWindowRect(wnd,c.byref(r));width,height=r.right-r.left,r.bottom-r.top
 dc=u.GetWindowDC(wnd);mem=g.CreateCompatibleDC(dc);bmp=g.CreateCompatibleBitmap(dc,width,height);old=g.SelectObject(mem,bmp)
 try:
  assert u.PrintWindow(wnd,mem,2);buf=c.create_string_buffer(width*height*4);g.GetBitmapBits(bmp,len(buf),buf)
  im=Image.frombuffer('RGB',(width,height),buf,'raw','BGRX',0,1);im.save(out);print(width,height)
 finally:g.SelectObject(mem,old);g.DeleteObject(bmp);g.DeleteDC(mem);u.ReleaseDC(wnd,dc)
if action=='capture':
 handle=wait(lambda k,title:k=='Chrome_WidgetWin_1' and 'ColorLens' in title);capture(handle)
elif action=='save':
 assert not out.exists() and out.suffix in ['.zip','.sqlite','.html'] and Path(__file__).parent.resolve() in out.parents
 handle=wait(lambda k,title:k=='#32770' and ('另存为本机文件' in title or '备份已保存' in title))
 time.sleep(.4);edits=[h for h in enum(handle) if desc(h)[0]=='Edit'];assert edits
 edit=next((h for h in edits if u.GetDlgCtrlID(h)==1148),edits[0]);name=c.create_unicode_buffer(str(out));assert u.SendMessageW(edit,0xc,0,c.addressof(name));time.sleep(.2)
 current=c.create_unicode_buffer(1000);u.SendMessageW(edit,0xd,1000,c.addressof(current));assert current.value==str(out)
 button=u.GetDlgItem(handle,1);assert button;u.PostMessageW(handle,0x111,1,button)
 for _ in range(85):
  if out.exists():break
  time.sleep(.1)
 assert out.exists(), 'file not saved. Number of visible dialogs: '+str(sum(desc(h)[0]=='#32770' for h in enum()))
 if out.suffix=='.sqlite':
  confirm=wait(lambda k,title:k=='#32770' and '数据备份' in title);u.PostMessageW(confirm,0x10,0,0)
 print(out.name,out.stat().st_size)
