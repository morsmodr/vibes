"""Check the verifier offline using any complete matched study."""
from copy import deepcopy
from pathlib import Path
import sys
import unittest

from contract import validate
from score import compare
from verify import verify


class SnapshotTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not hasattr(cls, 'folder'):
            raise unittest.SkipTest('Pass a complete snapshot directory to test_study.py')
        cls.snapshot = verify(cls.folder)

    def reject(self, change):
        m = deepcopy(self.snapshot)
        change(m)
        with self.assertRaises(ValueError):
            validate(m,self.folder)

    def test_identical(self):
        for engine in ('live','eevee','cycles'):
            p=self.folder/(engine+'.png')
            self.assertEqual(compare(p,p)['loss'],0)

    def test_mismatch(self):
        a,b = (self.folder/(e+'.png') for e in ('live','cycles'))
        self.assertGreater(compare(a,b)['loss'],0)
        self.assertEqual(compare(a,b),compare(b,a))

    def test_bad_pose(self):
        self.reject(lambda m:m.update(eye=[0]*16))

    def test_unknown_version(self):
        self.reject(lambda m:m.update(format="unversioned"))

    def test_missing_home(self):
        self.reject(lambda m:m['meshes'].remove(next(o for o in m['meshes'] if o['kind']=='house')))

    def test_invalid_depth(self):
        self.reject(lambda m:m.update(depth=[0,2**32,'Float32Array']))

    def test_misnamed_normal(self):
        self.reject(lambda m:next(o for o in m['meshes'] if o['kind']=='ranges')['surface']
                    ['channels'].update(normal='terrain-normal.exr'))


    def test_rock_identity(self):
        from rock_score import rock
        p = self.folder / 'live.png'
        self.assertEqual(rock('ledge', p, p), 0)

    def test_protected_seam_and_orientation(self):
        from unittest.mock import patch
        import numpy as np
        from verify import pair
        from contract import read_array
        before = self.folder
        after = before/'virtual'
        a = deepcopy(self.snapshot)
        a['recipe'] = {'carve':0}
        b = deepcopy(a)
        b['recipe']['geology'] = {'basin':[.5,0,1], 'alpine':[.75,.5,0]}
        terrain = next(o for o in a['meshes'] if o['kind']=='terrain')
        position = terrain['attrs']['position'][1:]
        original = read_array(position, before/'data.bin').reshape(-1,3)
        def read(ref,path):
            if path.parent == after and ref == position:
                return changed.ravel()
            return read_array(ref, before/'data.bin')
        with patch('verify.verify', side_effect=lambda p: a if p == before else b), \
             patch('verify.read_array', side_effect=read), patch.object(Path, 'read_bytes', return_value=b''):
            changed = original.copy()
            i = np.argmax(abs(original[:,0]))
            changed[i,1] += .5
            with self.assertRaisesRegex(ValueError, 'Shore or join'):
                pair(before, after, before)
            if a['name']=='basin':
                changed = original.copy()
                faces = read_array(terrain['faces'],before/'data.bin').reshape(-1,3)
                u,v,w = original[faces].transpose(1,0,2)
                eligible = (np.linalg.norm(u-v,axis=1)<1.1) & (abs(np.cross(v-u,w-u)[:,1])>.01)
                i,j,_ = faces[np.flatnonzero(eligible)[0]]
                changed[i,::2] = changed[j,::2]
                with self.assertRaisesRegex(ValueError, 'Folded or collapsed'):
                    pair(before, after, before)


if __name__=='__main__':
    SnapshotTest.folder=Path(sys.argv.pop())
    unittest.main()
