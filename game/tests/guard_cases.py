"""Destructive scenarios run only against the disposable repository created below."""
from pathlib import Path
import shutil, sys, tempfile, unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
import guard as g

class Checks(unittest.TestCase):
    def test_no_new_failure(self):
        ok=[('price','order','pass')]
        g.compare(ok,ok)
        for bad in [[],[('price','order','skip')],[('price','order','fail')],ok+[('other','x','fail')]]:
            self.assertRaises(RuntimeError,g.compare,ok,bad)

    def test_repo(self):
        with tempfile.TemporaryDirectory(prefix='ledger-guard-fixture-') as name:
            d=Path(name)
            g.STATE=d/'controller'
            g.DOC=d/'docs'
            g.DOC.mkdir()
            (g.DOC/'STATUS.md').write_text('## Claims\n|---|---|---|---|\n')
            g.TREES=d/'trees'
            repo=d/'repo'
            g.run(d,'git','init','-q','-b','main',str(repo))
            g.LIVE=repo
            g.git('config','user.name','guard fixture')
            g.git('config','user.email','guard@example.invalid')
            g.git('config','core.autocrlf','false')
            g.git('config','commit.gpgSign','false')
            def commit(root,path,text):
                p=root/path
                p.parent.mkdir(exist_ok=True,parents=True)
                p.write_bytes(text.encode())
                g.git('add','--',path,root=root)
                g.git('commit','-qm','example',root=root)
                return g.sha(root=root)
            base=commit(repo,'game/price.js','one')
            g.git('worktree','add','-q','-b','v2',str(d/'play'),base)
            g.LIVE=d/'play'
            hooks=g.STATE/'hooks'
            hooks.mkdir(parents=True)
            shutil.copyfile(g.BIN/'guard-ref',hooks/'reference-transaction')
            g.git('config','core.hooksPath',hooks.as_posix())
            a=g.start('session-a','pricing')
            b=g.start('session-b','construction')
            c=g.start('session-c','conflict')
            self.assertNotEqual(a,b)
            x=commit(a,'game/price.js','two')
            y=commit(b,'game/queue.js','two')
            z=commit(c,'game/price.js','three')
            self.assertRaises(RuntimeError,g.git,'update-ref','refs/heads/v2',z,base)
            self.assertRaises(RuntimeError,g.candidate,x,z)
            revert=commit(a,'game/price.js','one')
            self.assertRaises(RuntimeError,g.reject_reversions,x,revert)
            late=commit(b,'game/data/tutorial/ch1.json','{}')
            self.assertRaises(RuntimeError,g.candidate,x,late)
            # Stub only the expensive test run in this tiny fixture. Use real Git, ACLs and queue.
            def fake(ref,base=None):
                g.write(g.STATE/'baselines'/(ref+'.jsonl'),[])
            g.verify=fake
            g.acl('on')
            try:
                self.assertRaises(PermissionError,(g.LIVE/'game/price.js').write_text,'broken')
                for n,tip in enumerate([x,y,z]):
                    g.write(g.STATE/f'queue/{n}.json',dict(tip=tip))
                g.drain()
                self.assertIn('error',g.read(g.STATE/'history/2.json'))
                self.assertEqual((g.LIVE/'game/price.js').read_text(),'two')
                self.assertEqual((g.LIVE/'game/queue.js').read_text(),'two')
                self.assertEqual(g.sha('refs/ledger/checkpoints/'+x),x)
                self.assertRaises(RuntimeError,g.guard_live,x)
                self.assertRaises(RuntimeError,g.git,'update-ref','-d','refs/ledger/checkpoints/'+x)
                g.write(g.STATE/'publishing.json',dict(base=x,candidate=g.sha()))
                g.acl('off')
                g.drain()
                g.acl('check')
                g.submit(x)
                self.assertEqual(g.git('rev-parse','HEAD^{tree}'),g.git('rev-parse',x+'^{tree}'))
            finally:
                g.acl('off')

if __name__=='__main__': unittest.main()

