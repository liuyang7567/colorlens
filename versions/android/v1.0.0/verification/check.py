from pathlib import Path
import csv, json, re, sys, hashlib
base=Path(sys.argv[1]) if len(sys.argv)>1 else Path(__file__).resolve().parent
read=lambda n:json.loads((base/n).read_text(encoding='utf-8-sig'))
ref=read('desktop-reference.json'); phone=read('five.json'); web=ref['results']; measured=phone['readings']
with (base/'five.csv').open(encoding='utf-8-sig',newline='') as f: rows=list(csv.DictReader(f))
assert len(measured)==len(web)==len(rows)==5
assert ref['image']['sha256']==phone['imageSha256'] and phone['simulated'] and phone['control']==1
assert phone['width']==1440 and phone['height']==900
assert phone['delta_e_matrix']==ref['matrix'] and len(ref['matrix'])==5 and all(len(r)==5 for r in ref['matrix'])
for idx,(a,b,c) in enumerate(zip(web,measured,rows)):
    for k in ('id','sample_bounds','pixels','rgb','lab','hsv','delta_e','spread','sharpness','clipped','dark'):
        assert a[k]==b[k],(idx,k,a[k],b[k])
    for k in ('x','y','w','h'): assert ref['rois'][idx][k]==phone['regions'][idx][k]
    assert c['id']==a['id'] and c['sha256']==phone['imageSha256'] and 'SIMULATED' in c['source'] and c['valid']=='true' and b['valid']
    assert float(c['DE00'])==a['delta_e'] and int(c['pixels'])==a['pixels']
    for k,names in {'rgb':['R','G','B'],'lab':['L*','a*','b*'],'hsv':['H_deg','S_pct','V_pct']}.items():
        assert [float(c[n]) for n in names]==a[k]
ui=lambda n:(base/(n+'.xml')).read_text(encoding='utf-8-sig')
assert re.findall(r'text="([0-9]+\.[0-9]{4})"',ui('03-matrix'))==[f'{n:.4f}' for row in ref['matrix'] for n in row]
assert 'R3 对照' in ui('06-reopened') and '0.8485' in ui('06-reopened')
assert '有效像素不足 400' in ui('08-invalid') and 'RGB' not in ui('08-invalid')
assert '169   114   75' in ui('12-typed') and '8064 有效像素' in ui('12-typed')
assert '相机 · 本机图像' in ui('13-camera') and '1392 × 1856' in ui('13-camera')
assert 'INTERNET' not in (base/'package.txt').read_text() and 'application-debuggable' not in (base/'package.txt').read_text()
result={'comparison':'ColorLens 2.4.0-g2 vs Field 1.0.0 Android API 36 emulator','imageSha256':phone['imageSha256'],'simulated':True,'pixels':sum(a['pixels'] for a in measured),'matrix_matching':25,'matrix_screen_matches':True,'csv_rows_matching':len(rows),'rgb_lab_hsv_match':True,'sharpness_spread_clipped_dark_match':True,'R3_R4':phone['delta_e_matrix'][2][3],'control_after_relaunch':'R3','physical_device':False,'limitations':'One synthetic sRGB PNG, no embedded ICC profile. Virtual camera only.'}
print(json.dumps(result,indent=2))
