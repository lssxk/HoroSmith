import struct, sys

def read_dex(path):
    d=open(path,'rb').read()
    assert d[:4]==b'dex\n', d[:8]
    def u32(o): return struct.unpack_from('<I',d,o)[0]
    string_ids_size=u32(0x38); string_ids_off=u32(0x3C)
    type_ids_size=u32(0x40); type_ids_off=u32(0x44)
    field_ids_size=u32(0x50); field_ids_off=u32(0x54)
    method_ids_size=u32(0x58); method_ids_off=u32(0x5C)
    class_defs_size=u32(0x60); class_defs_off=u32(0x64)

    def uleb(o):
        b=d[o]; v=b&0x7f; o+=1
        while b&0x80:
            b=d[o]; v=((v<<7)|(b&0x7f)) if False else ((b&0x7f)<<(7*0)) + v
            o+=1
        return v,o
    def uleb2(o):
        v=0; shift=0; b=0x80
        while b&0x80:
            b=d[o]; o+=1
            v |= (b&0x7f)<<shift; shift+=7
        return v,o
    def string_at(i):
        off=u32(string_ids_off+4*i)
        n,_=uleb2(off)
        return d[off+1+0:off+1+n]
    def type_at(i):
        return string_at(u32(type_ids_off+4*i))
    return d,u32,uleb2,string_at,type_at,field_ids_off,method_ids_off,class_defs_size,class_defs_off

def dump_class(path, target):
    d,u32,uleb,string_at,type_at,fio,mio,csize,coff=read_dex(path)
    for i in range(csize):
        base=coff+32*i
        type_idx=u32(base)
        cname=type_at(type_idx)
        if target.encode() in cname:
            print(f'class {cname.decode()}  file={path}')
            class_data_off=u32(base+24)
            if not class_data_off:
                print('  (no class data)'); continue
            o=class_data_off
            sf,o=uleb(o); inf,o=uleb(o); dm,o=uleb(o); vm,o=uleb(o)
            print(f'  static_fields={sf} instance={inf} direct_methods={dm} virtual={vm}')
            idx=0
            for k in range(sf):
                diff,o=uleb(o); acc,o=uleb(o)
                idx+=diff
                fid=fio+8*idx
                fid_name=string_at(u32(fid+4)).decode()
                print(f'    static field  {fid_name}   flags=0x{acc:04x}')
            return

if __name__=='__main__':
    target=sys.argv[2]
    dump_class(sys.argv[1], target)
