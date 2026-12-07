import struct, sys
import dexpeek as D

def code_units(d, off):
    regs,ins,outs,tries,dbg,sz = struct.unpack_from('<HHHHII', d, off)
    insns = d[off+16: off+16+2*sz]
    return regs,ins,outs,sz,insns

def find_method(path, target, mname):
    d,u32,uleb,string_at,type_at,fio,mio,csize,coff=D.read_dex(path)
    for i in range(csize):
        base=coff+32*i
        cname=type_at(u32(base)).decode()
        if target not in cname: continue
        cdo=u32(base+24)
        if not cdo: continue
        o=cdo
        sf,o=uleb(o); inf,o=uleb(o); dm,o=uleb(o); vm,o=uleb(o)
        idx=0
        for k in range(sf):
            diff,o=uleb(o); acc,o=uleb(o); idx+=diff
        idx=0
        for k in range(inf):
            diff,o=uleb(o); acc,o=uleb(o); idx+=diff
        for grp,cnt in (('d',dm),('v',vm)):
            idx=0
            for k in range(cnt):
                diff,o=uleb(o); acc,o=uleb(o); co,o=uleb(o)
                idx+=diff
                mid=mio+8*idx
                name=string_at(u32(mid+4)).decode()
                if name==mname and co:
                    regs,ins,outs,sz,insns=code_units(d,co)
                    print(f'{cname} .{name} regs={regs} ins={ins} sz={sz}')
                    words=[struct.unpack_from('<H',insns,2*k)[0] for k in range(sz)]
                    print(' '.join(f'{w:04x}' for w in words))

if __name__=='__main__':
    find_method('apk/classes2.dex', sys.argv[1], sys.argv[2])
