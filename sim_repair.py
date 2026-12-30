"""Sim proof: counted BASALT logic vs repair logic on synthetic correlated paths.
Deterministic seeds. Down/flat/rally day, 9-10 coins, spread cost 5bp/order notional.
Old: 15s poll, z20(5m), base3% tilt to 6%/0.5%, scale to 0.6 gross, thr0.7%, DOT orders never fill.
New: 60s poll, z60(1h) min20, w=clamp(2%-1.5%z,0,6%), trend regime gross .2/.35/.6, thr1.5%, max6 orders/cycle, 30m per-symbol cooldown (brake-flat exempt).
"""
import random, statistics as st

COINS_OLD=['BTC','ETH','SOL','XRP','ADA','DOGE','LINK','AVAX','DOT','LTC']
COINS_NEW=[c for c in COINS_OLD if c!='DOT']

def run(new, drift_day, vol_day, seed):
    rng=random.Random(seed)
    coins=COINS_NEW if new else COINS_OLD
    step=60 if new else 15
    steps=86400//step
    # per-step vol scaled
    sv=vol_day*(step/86400)**0.5
    sd=drift_day*step/86400
    price={c:100.0 for c in coins}
    beta={c:rng.uniform(0.8,1.4) for c in coins}
    samples={c:[] for c in coins}
    hold={c:0.0 for c in coins}  # dollars
    cash=100000.0; orders=0; attempted=0; peak=100000.0; maxdd=0.0; gross_sum=0.0; cycles=0
    brake_open=100000.0; stopped=False; last={}
    for t in range(steps):
        common=rng.gauss(sd,sv)
        for c in coins:
            r=beta[c]*common+rng.gauss(0,sv*0.7)
            price[c]*= (1+r); hold[c]*=(1+r)
            samples[c].append(price[c])
            if len(samples[c])>(180 if new else 40): samples[c].pop(0)
        equity=cash+sum(hold.values())
        peak=max(peak,equity); maxdd=max(maxdd,1-equity/peak)
        ratio=equity/brake_open
        if ratio<=0.96: stopped=True
        mult=0 if stopped else 0.5 if ratio<=0.98 else (1/3 if ratio>=1.03 else 1)
        # weights
        w={}
        for c in coins:
            s=samples[c][-(60 if new else 20):]
            if new:
                if len(s)<20: w[c]=0.0; continue
                m=st.mean(s); sd_=st.pstdev(s); z=(price[c]-m)/sd_ if sd_>0 else 0
                w[c]=min(0.06,max(0.0,0.02-0.015*z))
            else:
                if len(s)<12: z=0
                else:
                    m=st.mean(s); sd_=st.pstdev(s); z=(price[c]-m)/sd_ if sd_>0 else 0
                w[c]=min(0.06,max(0.005,0.03-(z/2)*0.03))
        if new:
            bs=samples['BTC'][-60:]
            trend=(price['BTC']/st.mean(bs)-1) if len(bs)>=20 and st.mean(bs)>0 else 0
            regime=0.20 if trend<-0.005 else 0.35 if trend<0 else 0.60
            tot=sum(w.values()); scale=min(1,regime/tot) if tot>0 else 0
        else:
            regime=0.60; tot=sum(w.values()); scale=min(1,0.60/tot)*mult if tot>0 else 0
        if new: scale*=mult
        thr=equity*(0.015 if new else 0.007)
        gross=sum(hold.values()); gross_sum+=gross/equity; cycles+=1
        budget=max(0,equity*regime*mult-gross) if new else max(0,equity*0.60-gross)
        sells=[];buys=[]
        for c in coins:
            target=equity*w[c]*scale; delta=target-hold[c]
            if target<=1e-9:
                if hold[c]>0: sells.append((abs(hold[c]),c,-hold[c]))
                continue
            if delta<0:
                if -delta<thr and hold[c]<=equity*0.06: continue
                sells.append((-delta,c,delta))
            else:
                amt=min(delta,budget)
                if amt<thr: continue
                buys.append((amt,c,amt)); budget-=amt
        sells.sort(reverse=True); buys.sort(reverse=True)
        todo=(sells+buys)[:6] if new else sells+buys
        for _,c,delta in todo:
            if new and mult>0 and t*step-last.get(c,-10**9)<1800: continue
            if new: last[c]=t*step
            attempted+=1
            if c=='DOT': continue  # 422 forever, never fills
            cost=abs(delta)*0.0005
            if delta<0:
                amt=min(-delta,hold[c]); hold[c]-=amt; cash+=amt-cost
            else:
                amt=min(delta,cash); hold[c]+=amt; cash-=amt+cost
            orders+=1
    equity=cash+sum(hold.values())
    return dict(attempted=attempted,orders=orders,equity=round(equity),ret=round((equity/100000-1)*100,2),
                maxdd=round(maxdd*100,2),avg_gross=round(gross_sum/cycles,3))

for name,drift,vol in [('down -3%/day',-0.03,0.025),('flat noisy',0.0,0.025),('rally +3%/day',0.03,0.025),('crash -6%/day',-0.06,0.04)]:
    for new in (False,True):
        rs=[run(new,drift,vol,1000+i) for i in range(5)]
        agg={k:round(st.mean([r[k] for r in rs]),2) for k in rs[0]}
        print(f"{name:16s} {'NEW' if new else 'OLD'} attempted/day={agg['attempted']:.0f} filled={agg['orders']:.0f} ret%={agg['ret']} maxDD%={agg['maxdd']} avg_gross={agg['avg_gross']}")
