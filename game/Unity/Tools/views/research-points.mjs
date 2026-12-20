import { learn, aheadOf, QUEUE, EXP_MAX } from '../core/research/research.js';

const encode=a=>Buffer.from(a.buffer,a.byteOffset,a.byteLength).toString('base64');

export function* beginPoints({world:w,date}) {
  const r=w.research;
  const result=yield {phase:'researchBegin',packet:{week:w.week,statWeek:r.statWeek??-1,weekOfMonth:date.weekOfMonth}};
  r.statWeek=result.statWeek;
  r.added.fill(0);
  r.paid.fill(0);
  r.sunk.fill(0);
  return result.credit;
}

const PICK=0, DROP_KNOWN=1, DROP_NEEDS=2, LEARN=3, PROGRESS=4, IDLE=5, POOL=6;

function shift(q,head) {
  q.copyWithin(head,head+1,head+QUEUE);
  q[head+QUEUE-1]=-1;
}

export function* spendPoints(ctx,credit) {
  const {world:w,tables}=ctx, r=w.research, nt=tables.techs.rows.length, q=r.queue;
  const packet={credit,width:QUEUE,known:encode(w.nations.tech),auto:encode(r.auto),queue:encode(q),
    cost:encode(r.cost),prog:encode(r.prog),pool:encode(r.pool),rate:encode(r.rate),added:encode(r.added),paid:encode(r.paid)};
  const result=yield {phase:'researchSpend',packet};
  const edits=Buffer.from(result.edits,'base64');
  let pos=0;
  const number=()=>{const x=edits.readDoubleLE(pos);pos+=8;return x;};
  for(let n=0;n<w.dims.nNations;n++) {
    const head=n*QUEUE, nation=tables.nations.rows[n].id;
    r.added[n]=number();
    r.pool[n]=0;
    for(;;) {
      const op=edits[pos++];
      if(op===IDLE||op===POOL) {
        r.pool[n]=number();
        if(op===IDLE&&!r.idle[n]) {
          r.idle[n]=1;
          ctx.alert({kind:'research-idle',nation});
        }
        break;
      }
      if(op===PICK) {
        q[head]=edits.readInt32LE(pos); pos+=4;
      } else r.idle[n]=0;
      const t=q[head], i=n*nt+t;
      if(op===PROGRESS) { r.prog[i]=number(); break; }
      const actor={type:'nation',id:nation}, target={type:'tech',id:tables.techs.rows[t].id};
      if(op===PICK) {
        ctx.reason({kind:'research',actor,act:'pick',target,amount:r.cost[i]});
        continue;
      }
      if(op===LEARN) {
        r.prog[i]=0;
        r.paid[n]=number();
        learn(ctx,n,t,'research');
        // Re-evaluate the explanation immediately after each discovery. Later
        // discoveries in the same batch may change the ahead-of-time penalty.
        const because=[{factor:'experience',value:EXP_MAX*r.exp[i]},
          {factor:'spread',value:r.spread[i]},{factor:'ahead of time',value:aheadOf(w,tables,n,t).pen}]
          .sort((a,b)=>b.value-a.value);
        ctx.reason({kind:'research',actor,act:'learn',target,amount:r.cost[i],because});
      } else if(op===DROP_KNOWN||op===DROP_NEEDS) {
        shift(q,head);
        ctx.reason({kind:'research',actor,act:'drop',target,because:[{factor:op===DROP_KNOWN?'known':'needs',value:1}]});
        continue;
      } else throw Error('Unexpected research spending edit');
      shift(q,head);
    }
  }
  if(pos!==edits.length) throw Error('Research spending result size mismatch');
}
