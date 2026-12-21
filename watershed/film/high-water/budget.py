"""Read-only rendering estimate and checkpoint rehearsal. No renderer or encoder."""
import hashlib, json, os, shutil, statistics, sys, tempfile
from pathlib import Path

MIB = 1 << 20
GIB = 1 << 30
RESERVE = 3 * GIB
# One aspect at a time. Upper bounds, not claims about encoder quality.
CAP = dict(cache=896, master=1024, delivery_and_posters=192, working_copy=192)
CHUNK = 8
TOTAL = 1080


def guard(free, remaining):
    if free < RESERVE + remaining:
        raise OSError(f"Need another {(RESERVE + remaining - free) / GIB:.2f} GiB")


def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for data in iter(lambda: f.read(MIB), b''):
            h.update(data)
    return h.hexdigest()


def checkpoint(path, identity, artifacts):
    """Use after decode validation. Never replace the last valid entry with an empty file."""
    if not artifacts or any(p.stat().st_size == 0 for p in artifacts):
        raise ValueError("Empty chunk")
    row = dict(identity=identity, hashes={str(p): digest(p) for p in artifacts})
    with tempfile.NamedTemporaryFile(dir=path.parent, mode='w', delete=False) as f:
        json.dump(row, f)
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name, path)


def reusable(path, identity):
    try:
        row = json.loads(path.read_text())
        return row['identity'] == identity and bool(row['hashes']) and all(
            digest(Path(p)) == h for p, h in row['hashes'].items())
    except (ValueError, KeyError, OSError, TypeError, AttributeError):
        return False


def preflight(root):
    full, seconds = 0, 0
    biggest = 0
    for name in ['gate', 'saddle']:
        folder = root / (name + '-bench')
        records = json.loads((folder / 'times.json').read_text())
        print(name, '32 samples, 720p still incl write', round(json.loads(
            (folder/'eevee.json').read_text())['renderWithWrite'], 3))
        for w in (1280, 2560, 1080):
            rows = [r for r in records if r['width'] == w and r['samples'] == 4 and r['rays']]
            assert len(rows) == 3
            values = [r['elapsed'] for r in rows]
            median = statistics.median(values)
            print(' ', w, 'median / min / max', *[round(v, 3) for v in (median, min(values), max(values))])
            if w != 1280:
                seconds += TOTAL / 2 * median
                full += TOTAL / 2 * statistics.mean(r['bytes'] for r in rows)
                biggest = max(biggest, *(r['bytes'] for r in rows))
    # The two grade dissolves require both valleys. Count strictly interior samples.
    layers = sum(17.5 < f/30 < 18.3 or 34.75 < f/30 < 35.65 for f in range(TOTAL))
    total = (TOTAL + layers)*2
    print(f'Unbounded {full/GIB:.2f} GiB. Camera only {seconds/60:.1f} min plus {2*layers} overlap layers.')
    for factor, extra in [(1, .5), (2, 1), (4, 1.5)]:
        print(f'{factor}x static cost + {extra}s/update + 10min setup + 20min encoding =',
              round((seconds * total / (2 * TOTAL) * factor + total * extra)/60+30), 'min before QA')
    # Two layers, 50 percent headroom over the largest measured EXR.
    scratch = 3 * CHUNK * biggest
    peak = scratch + sum(CAP.values()) * MIB
    print('MiB caps', CAP, 'scratch', round(scratch/MIB))
    print('Need %.2f GiB including %.1f GiB reserve' % ((peak+RESERVE)/GIB, RESERVE/GIB))
    batches = [(aspect, f, min(TOTAL, f+CHUNK)) for aspect in ['wide','tall'] for f in range(0,TOTAL,CHUNK)]
    assert sum(end-start for _,start,end in batches) == 2160
    for aspect, start, end in batches:
        guard(RESERVE + peak, peak)
    try:
        guard(RESERVE + peak - 1, peak)
    except OSError:
        pass
    else:
        raise AssertionError("Guard failed open")
    with tempfile.TemporaryDirectory(dir=root) as test:
        mark = Path(test)/'checkpoint.json'
        source = root/'window'
        identity = [digest(source/'scene.json'),digest(Path(__file__).with_name('cut.js')), 'still-only']
        checkpoint(mark, identity, [source/'eevee.png'])
        assert reusable(mark,identity) and not reusable(mark,identity+['different cut'])
        mark.write_text('{"hashes":')
        assert not reusable(mark,identity)
    print('PASS', len(batches), 'planned batches, reserve boundary, resume, changed cut and truncated checkpoint.')
    free = shutil.disk_usage(root).free
    print('Free %.2f GiB' % (free/GIB))
    try:
        guard(free,peak)
    except OSError as e:
        sys.exit('HOLD. '+str(e))
    print('Capacity check passed. No production authorization implied.')


if __name__ == '__main__':
    preflight(Path(sys.argv[1]).resolve())
