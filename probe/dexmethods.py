import struct, sys
import dexpeek as D

def dump(path, target):
    d,u32,uleb,string_at,type_at,fio,mio,csize,coff=D.read_dex(path)
    for i in range(csize):
        base=coff+32*i
        cname=type_at(u32(base)).decode()
        if target not in cname: continue
        print(f'class {cname}')
        class_data_off=u32(base+24)
        if not class_data_off:
            print('  no data'); continue
        o=class_data_off
        sf,o=uleb(o); inf,o=uleb(o); dm,o=uleb(o); vm,o=uleb(o)
        idx=0
        for k in range(sf):
            diff,o=uleb(o); acc,o=uleb(o); idx+=diff
        idx=0
        for k in range(inf):
            diff,o=uleb(o); acc,o=uleb(o); idx+=diff
        for group,cnt in (('direct',dm),('virtual',vm)):
            idx=0
            for k in range(cnt):
                diff,o=uleb(o); acc,o=uleb(o); code_off,o=uleb(o)
                idx+=diff
                mid=mio+8*idx
                mname=string_at(u32(mid+4)).decode()
                print(f'  {group:8s} {mname}   code=0x{code_off:x}')

if __name__=='__main__':
    for f in ['apk/classes2.dex']:
        dump(f, sys.argv[1])
