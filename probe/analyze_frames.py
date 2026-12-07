#!/usr/bin/env python3
"""解析小米运动健康 Transfer.device.log 的 L1 传输帧（A5A5 协议层）。

用法: python3 analyze_frames.py <log> [时间前缀]
时间前缀形如 "2026-12-02 11:25"；缺省时输出按小时汇总。
"""
import re
import sys
from collections import Counter, defaultdict

SEND_DATA = re.compile(
    r'-------------> SEND: DATA base: (\d+), nextseq: (\d+), size: (\d+), seq: (\d+)')
SEND_ACK = re.compile(
    r'-------------> SEND: ACK base: (\d+), nextseq: (\d+), size: (\d+), seq: (\d+)')
RECV = re.compile(r'-------------> RECEIVE: (DATA|ACK): seq-> (\d+), size:(\d+)')


def parse(path, prefix=None):
    tx_data, tx_ack, rx_data, rx_ack = [], [], [], []
    hours = defaultdict(lambda: [0, 0])
    for ln in open(path, encoding='utf-8', errors='replace'):
        if not ln.startswith('2026-'):
            continue
        ts = ln[:23]
        if prefix and not ts.startswith(prefix):
            continue
        m = SEND_DATA.search(ln)
        if m:
            tx_data.append((ts, int(m.group(1)), int(m.group(2)), int(m.group(3)), int(m.group(4))))
            hours[ts[11:16]][0] += int(m.group(3))
            continue
        m = SEND_ACK.search(ln)
        if m:
            tx_ack.append((ts, int(m.group(1)), int(m.group(2)), int(m.group(3)), int(m.group(4))))
            continue
        m = RECV.search(ln)
        if m:
            (rx_data if m.group(1) == 'DATA' else rx_ack).append((ts, int(m.group(2)), int(m.group(3))))
            hours[ts[11:16]][1] += int(m.group(3))
    return tx_data, tx_ack, rx_data, rx_ack, hours


def main():
    path = sys.argv[1]
    prefix = sys.argv[2] if len(sys.argv) > 2 else None
    tx_data, tx_ack, rx_data, rx_ack, hours = parse(path, prefix)

    if not prefix:
        print('minute  TX_bytes  RX_bytes')
        for k in sorted(hours):
            print(f'{k}  {hours[k][0]:>9}  {hours[k][1]:>9}')
        return

    print(f'== window {prefix} ==')
    print(f'TX DATA frames {len(tx_data)}  bytes {sum(f[3] for f in tx_data)}')
    print(f'TX ACK  frames {len(tx_ack)}')
    print(f'RX DATA frames {len(rx_data)}  bytes {sum(f[2] for f in rx_data)}')
    print(f'RX ACK  frames {len(rx_ack)}')
    if tx_data:
        print('TX seq range', min(f[4] for f in tx_data), '->', max(f[4] for f in tx_data))
        print('TX 首帧', tx_data[0])
        print('TX 末帧', tx_data[-1])
        print('分片大小分布 top10:', Counter(f[3] for f in tx_data).most_common(10))
    if tx_ack:
        print('ACK seq range', min(f[4] for f in tx_ack), '->', max(f[4] for f in tx_ack))


if __name__ == '__main__':
    main()
