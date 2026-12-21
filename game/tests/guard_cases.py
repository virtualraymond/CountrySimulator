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
            for name in g.WORKSPACE_FILES:
                for path,ending in [(g.DOC/name,b'\r\n'),(repo/'game/workspace'/name,b'\n')]:
                    path.parent.mkdir(parents=True,exist_ok=True)
                    path.write_bytes(b'original'+ending)
            g.git('add','--','game/workspace')
            base=commit(repo,'game/price.js','one')
            g.git('worktree','add','-q','-b','v2',str(d/'play'),base)
            g.LIVE=d/'play'
            hooks=g.STATE/'hooks'
            hooks.mkdir(parents=True)
            shutil.copyfile(g.BIN/'guard-ref',hooks/'reference-transaction')
            g.git('symbolic-ref','refs/heads/master','refs/heads/v2')
            g.git('config','core.hooksPath',hooks.as_posix())
            a=g.start('session-a','pricing')
            b=g.start('session-b','construction')
            c=g.start('session-c','conflict')
            self.assertNotEqual(a,b)
            finished={'last_assistant_message':'This session can be archived.'}
            def blocked(sid,data=finished):
                result=g.stop(data,sid)
                self.assertEqual(result.get('decision'),'block',result)
                return result['reason']
            blocked('')
            blocked('missing')
            self.assertEqual(g.stop(finished,'session-a'),{})
            for name in g.WORKSPACE_FILES:
                path=g.DOC/name
                original=path.read_bytes()
                path.write_bytes(b'pending')
                self.assertIn(name,blocked('session-a'))
                path.write_bytes(original)
            pending=a/'pending.txt'
            pending.write_text('pending')
            blocked('session-a')
            pending.unlink()
            ready=g.start('session-ready','clean delivery')
            x=commit(a,'game/price.js','two')
            self.assertIn('Undelivered',blocked('session-a'))
            self.assertEqual(g.stop({'last_assistant_message':'Blocked by conflict'},'session-a'),{})
            job=g.read(g.statepath('session-a'))
            g.write(g.statepath('session-a'),dict(job,private=x))
            blocked('session-a')
            blocked('session-a',{})
            y=commit(b,'game/queue.js','two')
            g.git('merge','--ff-only',y,root=ready)
            z=commit(c,'game/price.js','three')
            self.assertRaises(RuntimeError,g.git,'update-ref','refs/heads/v2',z,base)
            self.assertRaises(RuntimeError,g.candidate,x,z)
            revert=commit(a,'game/price.js','one')
            self.assertRaises(RuntimeError,g.reject_reversions,x,revert)
            late=commit(b,'game/data/tutorial/ch1.json','{}')
            self.assertRaises(RuntimeError,g.candidate,x,late)
            # Stub only the expensive test run in this tiny fixture. Use real Git, ACLs and queue.
            tested=[]
            def fake(ref,base=None):
                tested.append((ref,base))
                g.write(g.STATE/'baselines'/(ref+'.jsonl'),[])
            g.verify=fake
            g.acl('on')
            try:
                self.assertRaises(PermissionError,(g.LIVE/'game/price.js').write_text,'broken')
                for n,tip in enumerate([x,y,z]):
                    g.write(g.STATE/f'queue/{n}.json',dict(tip=tip))
                g.drain()
                self.assertEqual(g.stop(finished,'session-ready'),{})
                blocked('session-b')
                blocked('session-c')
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
                docs=g.start('session-docs','documentation only')
                start=g.sha()
                tested.clear()
                (g.STATE/'baselines'/(start+'.jsonl')).unlink()
                first=commit(docs,'game/README.MD','manual')
                job=dict(tip=first)
                self.assertEqual(g.integrate(job),first)
                self.assertEqual(job['verification'],'documentation-only')
                self.assertFalse((g.STATE/'baselines'/(first+'.jsonl')).exists())
                for path in ['docs/quick start.txt','game/workspace/.agents/skills/ledger-trade/SKILL.md',
                             'game/workspace/.claude/skills/ledger-trade/scripts/check.py',
                             '.codex/skills/example/agents/openai.yaml']:
                    last=commit(docs,path,'guide')
                g.write(g.STATE/'queue/docs.json',dict(tip=last))
                g.drain()
                self.assertEqual(g.read(g.STATE/'history/docs.json')['verification'],'documentation-only')
                self.assertEqual(g.sha(),last)
                self.assertEqual(tested,[])
                g.git('mv','game/README.MD','game/order.js',root=docs)
                mixed=commit(docs,'other.md','manual')
                self.assertFalse(g.documentation_only(last,mixed))
                self.assertFalse(g.documentation_only(mixed,last))
                self.assertRaises(RuntimeError,g.publish,last,mixed,True)
                g.integrate(dict(tip=mixed))
                self.assertEqual(tested,[(last,None),(mixed,last)])
                guard=commit(docs,'game/tools/guard.py','controller')
                self.assertFalse(g.documentation_only(mixed,guard))
                self.assertFalse(g.documentation_only(mixed,mixed))
                # Simulate non-regular modes without requiring symlink privileges.
                from unittest.mock import patch
                for mode in ('120000','160000'):
                    with patch.object(g,'git',return_value=f':000000 {mode} 0 1 A\0docs/link.md\0'):
                        self.assertFalse(g.documentation_only(mixed,guard))
            finally:
                g.acl('off')

if __name__=='__main__': unittest.main()

