"""Local Ledger integration. Only the installed copy runs the queue. Python 3.13, Windows."""
import argparse, collections, contextlib, hashlib, json, os, re, shutil, subprocess, sys, tempfile, time, uuid
from pathlib import Path

HOME = Path.home()
LIVE = HOME/'lon/v2'
STATE = HOME/'lon/.ledger'
DOC = HOME/'OneDrive/Desktop/Kingdom Simulator'
TREES = HOME/'.codex/worktrees'
BIN = Path(__file__).resolve().parent
GENERATED = re.compile(r'^game/data/(?:aurelith/start[^/]*\.json|tutorial/ch\d+\.json|tables/(?:methods|methodsteps|techs)\.json)$')
AREAS = {
    'construction': r'finance/|construction|statebuild|works|ai/gaps|budget|bpage',
    'prices': r'market/|households|production|finance/|trade/|price|goodcard',
    'labour': r'labour/|pop/|politics/|households|finance/investment',
    'opening': r'data/|start-|tutorial|warmup|core/',
}
def require(ok, reason):
    if not ok: raise RuntimeError(reason)

def run(folder, *args, env=None, codes=(0,), data=None, timeout=1800):
    result = subprocess.run(args, cwd=folder, env=env, input=data, capture_output=True,
                            text=True, encoding='utf8', errors='replace', timeout=timeout)
    require(result.returncode in codes, ' '.join(map(str,args[:4]))+' '+(result.stdout+result.stderr)[-1600:])
    return result.stdout.strip()

def git(*args, root=None, **kw):
    return run(root or LIVE,'git',*args,**kw)

def sha(ref='HEAD',root=None):
    return git('rev-parse','--verify','--end-of-options',ref+'^{commit}',root=root)

def clean(root):
    require(not git('status','--porcelain','--untracked-files=all',root=root),f'Uncommitted files at {root}')

def write(path, obj):
    path.parent.mkdir(parents=True,exist_ok=True)
    tmp = path.with_name(uuid.uuid4().hex+'.tmp')
    tmp.write_text(json.dumps(obj,ensure_ascii=False,indent=2),encoding='utf8')
    tmp.replace(path)

def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))

@contextlib.contextmanager
def lock(name):
    import msvcrt
    STATE.mkdir(exist_ok=True)
    with (STATE/(name+'.lock')).open('a+b') as handle:
        handle.seek(0)
        while True:
            try:
                msvcrt.locking(handle.fileno(),msvcrt.LK_NBLCK,1)
                break
            except OSError as e:
                if e.errno != 13: raise
                time.sleep(1)
        try: yield
        finally:
            handle.seek(0)
            msvcrt.locking(handle.fileno(),msvcrt.LK_UNLCK,1)

def acl(mode):
    run(BIN,'powershell.exe','-NoProfile','-NonInteractive','-File',str(BIN/'guard-acl.ps1'),str(LIVE),mode)

def diff(a,b):
    return set(git('diff','--no-renames','--name-only',a,b).splitlines())

def areas(paths):
    return {k for k,v in AREAS.items() if any(re.search(v,p) for p in paths)}

def imports(tree,paths):
    import posixpath
    files = sorted(p for p in paths if p.endswith(('.js','.mjs')) and not p.startswith('game/tests/'))
    out=set()
    for i in range(0,len(files),60):
        src=git('grep','-E',r'(from |import ).*\.',tree,'--',*files[i:i+60],codes=(0,1))
        for line in src.splitlines():
            _,file,code=line.split(':',2)
            for arg in re.findall(r"""(?:from\s*|import\s*)['"](\.[^'"]+)""",code):
                out.add(posixpath.normpath(posixpath.join(posixpath.dirname(file),arg)))
    return out

def overlap(base,tip):
    ancestor=git('merge-base',base,tip)
    a,b=diff(ancestor,tip),diff(ancestor,base)
    return dict(files=sorted(a&b), readers=sorted((imports(tip,a)&b)|(imports(base,b)&a)) if a and b else [],
                economy=sorted(areas(a)&areas(b)), ancestor=ancestor)

def manifest(ref):
    rows=git('ls-tree','-r',ref,'--','game').splitlines()
    result={}
    for row in rows:
        meta,path=row.split('\t',1)
        if GENERATED.match(path): result[path]=meta.split()[-1]
    return dict(revision=ref,tree=git('rev-parse',ref+':game'),outputs=result)

def compare(old,new):
    def by_status(rows,status):
        return collections.Counter((file,name) for file,name,outcome in rows if outcome==status)
    missing=by_status(old,'pass')-by_status(new,'pass')
    broken=by_status(new,'fail')-by_status(old,'fail')
    require(not missing and not broken, 'New failures or lost passes: '+str(list(missing|broken)[:15]))

def results(path):
    return [json.loads(line) for line in path.read_text(encoding='utf-8-sig').splitlines()]

def statepath(sid):
    require(re.fullmatch('[a-zA-Z0-9_-]{6,100}',sid),'Need a full unique session id')
    return STATE/'sessions'/(sid+'.json')

def claim(job,label):
    with lock('status'):
        p=DOC/'STATUS.md'
        raw=p.read_bytes()
        tag='sid:'+job['id'][:8]+'-'+job['id'][-6:]
        lines=[s for s in raw.decode('utf8').splitlines() if not s.startswith('| '+tag+' |')]
        if label:
            title=job['task'].replace('|','/').replace('\n',' ')[:53]
            line=f"| {tag} | {title} | {job['branch']} {label} | {time.strftime('%d %b')} |"
            lines.insert(next(i for i,s in enumerate(lines) if s.startswith('|---'))+1,line)
        nl='\r\n' if b'\r\n' in raw else '\n'
        text=nl.join(lines)+nl
        if text.encode()==raw: return
        require(p.read_bytes()==raw,'STATUS changed, retry')
        tmp=p.with_name('STATUS.'+uuid.uuid4().hex+'.tmp')
        try:
            tmp.write_bytes(text.encode())
            require(p.read_bytes()==raw,'STATUS changed, retry')
            tmp.replace(p)
        finally: tmp.unlink(missing_ok=True)

def start(sid,task):
    with lock('sessions'):
        path=statepath(sid)
        key='ledger-'+hashlib.sha256(sid.encode()).hexdigest()[:16]
        root=TREES/key/'v2'
        branch='session/'+key
        if not path.exists():
            base=sha('v2')
            git('worktree','add','-b',branch,str(root),base)
            write(path,dict(id=sid,root=str(root),branch=branch,base=base,task=task))
        job=read(path)
        require(git('branch','--show-current',root=root)==branch,'Wrong session checkout')
        if task:
            if not git('status','--porcelain',root=root) and git('rev-list','--count','v2..HEAD',root=root)=='0':
                git('merge','--ff-only','v2',root=root)
            job.pop('private',None)
            job['task']=task
            write(path,job)
            claim(job,'isolated')
        return root

WORKSPACE_FILES = (
    'AGENTS.md', 'CLAUDE.md',
    '.agents/skills/ledger-ui-check/SKILL.md',
    '.claude/skills/ledger-ui-check/SKILL.md',
    'docs/ledger/reference/ui/verification.md',
)

def verify_completion(sid):
    # Both Stop hooks use the installed controller. Read the exact published
    # commit, never a candidate, another session's index or a moving checkout.
    require(sid, 'Missing session ID. Restore the guarded session before archiving.')
    path=statepath(sid)
    require(path.is_file(), 'Missing session record. Run guard.py start with the full session ID.')
    job=read(path)
    root=Path(job['root'])
    require(root.is_dir() and job['id']==sid, 'Missing or mismatched session checkout.')
    require(git('branch','--show-current',root=root)==job['branch'], 'Session branch changed.')
    clean(root)
    master=sha('refs/heads/master')
    require(master==sha('refs/heads/v2'), 'Protected master and v2 disagree.')
    require(not git('rev-list','--max-count=1',master+'..'+sha(root=root)),
            f'Undelivered commits in {root}. Submit through the guard and verify inclusion on master.')
    different=[]
    for name in WORKSPACE_FILES:
        source=DOC/name
        blob=subprocess.run(['git','cat-file','blob',master+':game/workspace/'+name],
                            cwd=LIVE,capture_output=True,timeout=3)
        if (blob.returncode or not source.is_file() or
                source.read_bytes().replace(b'\r\n',b'\n')!=blob.stdout.replace(b'\r\n',b'\n')):
            different.append(name)
    require(not different, 'Workspace files differ from master: '+', '.join(different)+
            '. Reconcile your edits under game/workspace through the guard. Coordinate other edits with their owner.')
    return job

def stop(data,sid):
    last=(data.get('last_assistant_message') or '').strip()
    if not last or last.endswith('This session can be archived.'):
        try:
            job=verify_completion(sid)
            if job['task']: claim(job,'')
        except Exception as error:
            return {'decision':'block','reason':'Cannot archive. '+str(error)}
        return {}
    if not sid: return {}
    path=statepath(sid)
    if not path.exists(): return {}
    job=read(path)
    root=Path(job['root'])
    if not root.exists(): return {}
    dirty=git('status','--porcelain',root=root)
    if dirty or (git('rev-list','--count','v2..HEAD',root=root)!='0' and job.get('private')!=sha(root=root)):
        if not last.lstrip('# *').startswith(('Blocked','🛑 ACTION NEEDED')):
            return {'decision':'block','reason':f'Unintegrated work in {root}. Commit your files and run guard.py submit from there.'}
    elif job['task']: claim(job,'')
    return {}

def hook():
    data=json.load(sys.stdin)
    sid=data.get('session_id') or os.environ.get('CODEX_THREAD_ID','')
    if data.get('hook_event_name')=='SessionStart':
        if not sid: return
        if data.get('cwd') and not Path(data['cwd']).resolve().is_relative_to(DOC): return
        root=start(sid,'')
        print(json.dumps({'hookSpecificOutput':{'hookEventName':'SessionStart','additionalContext':
            f'Isolated Ledger game at {root}/game for {sid}. Before editing run python "{STATE}/guard.py" start {sid} "task and files". Use only its returned game checkout. Submit from that checkout. v2 is protected.'}}))
        return
    result=stop(data,sid)
    if result: print(json.dumps(result))

def report(sid,label):
    if sid:
        p=statepath(sid)
        if p.exists(): claim(read(p),label)

def checkout(repo,commit,d):
    # Independent temporary clone. Even a test that writes to its own index cannot affect v2.
    run(d,'git','clone','--quiet','--no-checkout','--local',str(repo),str(d/'v2'))
    root=d/'v2'
    git('config','core.autocrlf','false',root=root)
    git('checkout','--quiet','--detach',commit,root=root)
    return root

def verify(ref,base=None):
    with tempfile.TemporaryDirectory(prefix='ledger-'+ref[:12]+'-') as tmp:
        d=Path(tmp).resolve()
        root=checkout(LIVE,ref,d)
        game=root/'game'
        env=dict(os.environ,LON_MAP_DIR=str(DOC/'docs/ledger/map'))
        # Existing table tests resolve the untracked design relative to the game checkout.
        design=HOME/'lon/design/tables'
        if design.is_dir(): shutil.copytree(design,d/'design/tables')
        def node(*args):
            return run(game,'node',*args,env=env)
        changed=diff(base,ref) if base else set()
        for script in ('methods-gen.js','techs-grants.js','make-test-maps.js'):
            node('tools/'+script,'--check')
        if any(re.match(r'game/data/aurelith/(?:rule-start/|start[^/]*\.json)',p) for p in changed):
            node('tools/start-settle.mjs')
            clean(root)
        if any(p.startswith(('game/data/tutorial/','game/data/aurelith/start')) for p in changed):
            node('tools/make-tutorials.js')
            clean(root)
        node('tools/map-check.mjs')
        if (game/'tools/coverage.mjs').exists() and base:
            node('tools/coverage.mjs','--base',base)
        report_file=d/'out.jsonl'
        cmd=['node','--test','--test-reporter='+(BIN/'guard-results.mjs').as_uri(),'--test-reporter-destination='+str(report_file)]
        rc=subprocess.run(cmd,cwd=game,env=env,timeout=1800).returncode
        rows=results(report_file)
        errors=[t for t in rows if t[2]=='fail']
        require(len(rows)>1000 and rc==int(bool(errors)), 'Test runner incomplete')
        if base: compare(results(STATE/'baselines'/(base+'.jsonl')),rows)
        clean(root)
        require(sha(root=root)==ref,'Tests moved candidate HEAD')
        dest=STATE/'baselines'/(ref+'.jsonl')
        dest.parent.mkdir(exist_ok=True)
        shutil.copyfile(report_file,dest)
        print(f'{len(rows)} checks, {len(errors)} known failures',flush=True)

def guard_live(base):
    require(git('symbolic-ref','HEAD')=='refs/heads/v2' and sha()==base,'Live branch changed, retry')
    require(Path(git('config','--get','core.hooksPath')).resolve()==(STATE/'hooks').resolve(),'Missing Git protection')
    require((STATE/'hooks/reference-transaction').read_bytes()==(BIN/'guard-ref').read_bytes(),'Hook changed')
    clean(LIVE)
    acl('check')

def recover():
    p=STATE/'publishing.json'
    if not p.exists(): return
    txn=read(p)
    acl('on')
    require(sha() in [txn['base'],txn['candidate']],'Unexpected revision during recovery')
    clean(LIVE)
    p.unlink()

def documentation_only(base,ref):
    # Inspect the merged tree. No rename detection: both old and new paths
    # must qualify. NUL separation preserves spaces, tabs and non-ASCII names.
    raw=git('diff','--raw','--no-abbrev','--no-renames','-z',base,ref,'--')
    parts=raw.split('\0')
    if not raw or parts[-1] or len(parts)%2!=1: return False
    for meta,path in zip(parts[::2],parts[1::2]):
        fields=meta.split()
        if len(fields)!=5 or fields[-1] not in ('A','M','D'): return False
        if fields[0] not in (':000000',':100644',':100755') or fields[1] not in ('000000','100644','100755'): return False
        if any(ord(c)<32 for c in path) or '\ufffd' in path: return False
        if path.lower().endswith(('.md','.mdx','.markdown')): continue
        if re.match(r'^(?:game/)?(?:workspace/)?(?:docs/|\.(?:agents|claude|codex)/skills/)',path): continue
        return False
    return True

def publish(base,ref,documentation=False):
    guard_live(base)
    if documentation:
        require(documentation_only(base,ref),'Unexpected executable change')
    else:
        require((STATE/'baselines'/(ref+'.jsonl')).exists(),'Untested candidate')
    require(not git('rev-list','--max-count=1',ref+'..'+base),'Not fast forward')
    git('update-ref','refs/ledger/checkpoints/'+base,base)
    p=STATE/'publishing.json'
    write(p,dict(base=base,candidate=ref))
    try:
        acl('off')
        clean(LIVE)
        require(sha()==base,'Concurrent promotion')
        git('merge','--ff-only','--no-edit',ref,env=dict(os.environ,LEDGER_PROMOTE=base+' '+ref))
    finally:
        acl('on')
    require(sha()==ref,'Wrong published revision')
    clean(LIVE)
    p.unlink()

def reject_reversions(base,ref):
    # Check complete blobs against earlier states even on a fast-forward with no textual conflict.
    changed={}
    for line in git('diff','--no-renames','--raw','--no-abbrev',base,ref).splitlines():
        meta,path=line.split('\t',1)
        if meta.endswith(' M'): changed[path]=meta.split()[3]
    files=sorted(changed)
    for i in range(0,len(files),50):
        raw=git('log','--raw','--no-abbrev','--format=','--no-renames','--first-parent','-150',base,'--',*files[i:i+50])
        for line in raw.splitlines():
            if not line.startswith(':'): continue
            meta,path=line.split('\t',1)
            require(changed.get(path)!=meta.split()[2],f'{path} returns to an older complete file. Review the overwritten change before integrating.')

def candidate(base,tip):
    if base==tip or not git('rev-list','--max-count=1',base+'..'+tip): return base
    info=overlap(base,tip)
    print('Overlap',json.dumps(info),flush=True)
    tree=git('merge-tree','--write-tree',base,tip).splitlines()[0]
    require(re.fullmatch('[0-9a-f]{40}',tree),'Merge conflict')
    changed=diff(base,tree)
    # A generated file from an older economic context requires regeneration on current v2.
    if info['ancestor']!=base and any(GENERATED.match(f) for f in changed):
        raise RuntimeError('Refresh generated data on current v2 before submitting')
    if info['ancestor']==base: return tip
    return git('commit-tree',tree,'-p',base,'-p',tip,'-m','Integrate '+tip[:12]+' on tested v2 '+base[:12])

def integrate(job):
    base=sha('v2')
    guard_live(base)
    if job.get('rollback'):
        old=job['rollback']
        require(sha('refs/ledger/checkpoints/'+old)==old,'Not a checkpoint')
        require(job['tip']==base,'Newer work present, reassess rollback')
        ref=git('commit-tree',git('rev-parse',old+'^{tree}'),'-p',base,'-m','Recover checkpoint '+old)
    else:
        ref=candidate(base,job['tip'])
    if base==ref: return base
    if not job.get('rollback'): reject_reversions(base,ref)
    git('update-ref','refs/ledger/candidates/'+ref,ref)
    documentation=not job.get('rollback') and documentation_only(base,ref)
    if documentation:
        # Never manufacture test results. A subsequent code change will
        # establish a real baseline if the current tip has none.
        job['verification']='documentation-only'
        print('Documentation or skills only. Game checks skipped.',flush=True)
    else:
        if not (STATE/'baselines'/(base+'.jsonl')).exists(): verify(base)
        verify(ref,base)
    write(STATE/'manifests'/(ref+'.json'),manifest(ref))
    publish(base,ref,documentation)
    return ref

def drain():
    with lock('queue'):
        recover()
        for path in sorted((STATE/'queue').glob('*.json')):
            job=read(path)
            sid=job.get('sid')
            try:
                report(sid,'testing')
                job['published']=integrate(job)
            except Exception as e:
                job['error']=str(e)
            write(STATE/'history'/path.name,job)
            path.unlink()
            report(sid,'needs review' if 'error' in job else '')
            if (STATE/'publishing.json').exists(): break

def submit(rollback=None):
    if rollback:
        require(re.fullmatch('[a-f0-9]{40}',rollback),'Use full checkpoint id')
        job=dict(tip=sha('v2'),rollback=rollback)
    else:
        root=Path(git('rev-parse','--show-toplevel',root=Path.cwd())).resolve()
        require(root!=LIVE.resolve() and git('rev-parse','--path-format=absolute','--git-common-dir',root=root)==git('rev-parse','--path-format=absolute','--git-common-dir'),'Submit from a linked private checkout')
        clean(root)
        branch=git('branch','--show-current',root=root)
        require(branch and branch!='v2','Commit on a private branch')
        sid=next((p.stem for p in (STATE/'sessions').glob('*.json') if Path(read(p)['root'])==root),None)
        job=dict(tip=sha(root=root),branch=branch,sid=sid)
        if sid: require(read(statepath(sid))['branch']==branch,'Session branch changed')
    name=str(time.time_ns())+'-'+uuid.uuid4().hex+'.json'
    report(job.get('sid'),'queued')
    write(STATE/'queue'/name,job)
    drain()
    done=read(STATE/'history'/name)
    require('published' in done,done.get('error','Integration interrupted'))
    require(not git('rev-list','--max-count=1','v2..'+job['tip']),'Submitted work missing from v2')
    print('Integrated',done['published'])

def park(sid):
    p=statepath(sid)
    j=read(p)
    root=Path(j['root'])
    clean(root)
    require(Path(git('rev-parse','--show-toplevel',root=Path.cwd()))==root,'Use your private checkout')
    j['private']=sha(root=root)
    write(p,j)
    claim(j,'')
    print('Saved private revision',j['private'])

def status():
    print('v2',sha('v2'))
    print(git('worktree','list'))
    for job in sorted((STATE/'queue').glob('*.json')): print('queued',read(job))
    for p in sorted((STATE/'sessions').glob('*.json')):
        j=read(p)
        root=Path(j['root'])
        if root.exists():
            tip=sha(root=root)
            dirty=git('status','--porcelain',root=root)
            if dirty or git('rev-list','--count','v2..'+tip)!='0':
                print(j['task'],overlap(sha('v2'),tip),dirty)
    if (STATE/'publishing.json').exists(): print('Interrupted promotion. Run drain.')

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('action',choices=('start','private','submit','drain','rollback','status','hook','overlap'))
    parser.add_argument('args',nargs='*')
    opt=parser.parse_args()
    if opt.action=='start': print(start(*opt.args)/'game')
    if opt.action=='private': park(*opt.args)
    if opt.action=='submit': submit()
    if opt.action=='drain': drain()
    if opt.action=='rollback': submit(*opt.args)
    if opt.action=='status': status()
    if opt.action=='hook': hook()
    if opt.action=='overlap': print(overlap(sha('v2'),sha(root=Path.cwd())))

if __name__=='__main__':
    try: main()
    except Exception as e:
        print('Ledger guard:',e,file=sys.stderr)
        sys.exit(1)

