import os
from pathlib import Path
import mysql.connector, csv, json, random, time, statistics
from datetime import datetime

CONFIG = dict(
    host=os.getenv("BENCH_DB_HOST", "127.0.0.1"),
    port=int(os.getenv("BENCH_DB_PORT", "3306")),
    user=os.getenv("BENCH_DB_USER", "root"),
    password=os.environ["BENCH_DB_PASSWORD"],
)
SCALES = [(200,10),(2000,10),(10000,10),(2000,100),(2000,250)]
FIELD_COUNTS = [5,25,100,500,1000]
THRESHOLD = 98      # dynamic test: value > THRESHOLD (was 90). 98 -> only value 99 matches (~10% of rows with the field)
RUN_CORE = False    # set True to also rerun the (slow) core experiments
OUT = Path(__file__).resolve().parent / ('benchmark_results_dynamic_t98_' + datetime.now().strftime('%Y%m%d_%H%M%S'))

def original(patients, visits, folder):
    folder.mkdir(parents=True, exist_ok=True)
    import os, json, random, time, statistics, csv
    from datetime import datetime, timedelta
    from collections import defaultdict
    import mysql.connector

    N,V,RUNS = patients,visits,30
    assert N>0 and V>0 and RUNS>=5
    rng=random.Random(42)
    c=mysql.connector.connect(**CONFIG, database='clinic_bench')
    q=c.cursor(buffered=True)
    def execute(sql,args=()):
        q.execute(sql,args)
        return q.fetchall() if q.with_rows else []
    for t in ['a','ap','b','bh','c']:
        execute('DROP TABLE IF EXISTS bench_'+t)
    base='patient_id INT NOT NULL, visit_id INT NOT NULL, observed_at DATETIME NOT NULL'
    for t in ['a','ap']:
        extra=', seizure_count INT GENERATED ALWAYS AS (CAST(JSON_UNQUOTE(JSON_EXTRACT(answers,\'$.seizure_count\')) AS SIGNED)) STORED, INDEX ix_range(seizure_count)' if t=='ap' else ''
        execute(f'CREATE TABLE bench_{t} ({base}, answers JSON NOT NULL, PRIMARY KEY(visit_id), INDEX ix_trend(patient_id,observed_at){extra}) ENGINE=InnoDB')
    for t in ['b','bh']:
        pk='PRIMARY KEY(patient_id,field_id)' if t=='b' else 'PRIMARY KEY(visit_id,field_id), INDEX ix_trend(patient_id,field_id,observed_at)'
        execute(f'CREATE TABLE bench_{t} ({base}, field_id INT NOT NULL, val JSON NOT NULL, {pk}, INDEX ix_field(field_id)) ENGINE=InnoDB')
    execute(f'''CREATE TABLE bench_c ({base}, field_id INT NOT NULL, value_numeric DECIMAL(12,4), value_boolean BOOLEAN, value_text TEXT, value_date DATE, value_json JSON, PRIMARY KEY(visit_id,field_id), INDEX ix_trend(patient_id,field_id,observed_at), INDEX ix_range(field_id,value_numeric), CHECK ((value_numeric IS NOT NULL)+(value_boolean IS NOT NULL)+(value_text IS NOT NULL)+(value_date IS NOT NULL)+(value_json IS NOT NULL)=1)) ENGINE=InnoDB''')
    execute('''CREATE TRIGGER bench_b_archive BEFORE UPDATE ON bench_b FOR EACH ROW INSERT INTO bench_bh VALUES(OLD.patient_id,OLD.visit_id,OLD.observed_at,OLD.field_id,OLD.val)''')
    keys=['seizure_count','peak_flow','inhaler_used','symptom_notes','triggers']
    def make(p,v):
        return (p,(p-1)*(V+1)+v,datetime(2024,1,1)+timedelta(days=30*v),[rng.randrange(20),rng.randrange(150,450),bool(rng.randrange(2)),'Synthetic note', ['dust','cold_air']])
    def rows(record):
        p,i,d,vals=record
        a=(p,i,d,json.dumps(dict(zip(keys,vals))))
        b=[(p,i,d,f,json.dumps(x)) for f,x in enumerate(vals,1)]
        typed=[(p,i,d,f,x if f in (1,2) else None,int(x) if f==3 else None,x if f==4 else None,None,json.dumps(x) if f==5 else None) for f,x in enumerate(vals,1)]
        return a,b,typed
    ins={t:f'INSERT INTO bench_{t} VALUES (%s,%s,%s,%s)' for t in ['a','ap']}; ins['ap']='INSERT INTO bench_ap(patient_id,visit_id,observed_at,answers) VALUES (%s,%s,%s,%s)'
    ins.update({t:f'INSERT INTO bench_{t} VALUES (%s,%s,%s,%s,%s)' for t in ['b','bh']}); ins['c']='INSERT INTO bench_c VALUES ('+','.join(['%s']*9)+')'
    for start in range(1,N+1,100):
        batch=defaultdict(list)
        for p in range(start,min(start+100,N+1)):
            for v in range(1,V+1):
                a,b,typed=rows(make(p,v)); batch['a'].append(a); batch['ap'].append(a); batch['b' if v==V else 'bh'].extend(b); batch['c'].extend(typed)
        for t,data in batch.items(): q.executemany(ins[t],data)
        c.commit()
    for t in ins: execute('ANALYZE TABLE bench_'+t)
    print('Seeded',N*V,'visits;',N*V*5,'observations per pattern')
    print('Server:',execute('SELECT VERSION()'))
    p=min(42,N); visit=(p-1)*(V+1)+V
    queries={}
    for t in ['a','ap']:
        val="CAST(JSON_UNQUOTE(JSON_EXTRACT(answers,'$.seizure_count')) AS SIGNED)"
        queries['W1',t]=(f'SELECT answers FROM bench_{t} WHERE visit_id=%s',(visit,))
        queries['W2',t]=(f'SELECT observed_at,{val} FROM bench_{t} WHERE patient_id=%s ORDER BY observed_at DESC',(p,))
        queries['W3',t]=(f'SELECT patient_id,visit_id,{val} FROM bench_{t} WHERE '+('seizure_count' if t=='ap' else val)+' > 18',())
    val='CAST(JSON_UNQUOTE(val) AS SIGNED)'
    queries['W2','b']=(f'SELECT observed_at,{val} FROM bench_b WHERE patient_id=%s AND field_id=1 UNION ALL SELECT observed_at,{val} FROM bench_bh WHERE patient_id=%s AND field_id=1 ORDER BY observed_at DESC',(p,p))
    queries['W3','b']=(f'SELECT patient_id,visit_id,{val} FROM bench_b WHERE field_id=1 AND {val}>18 UNION ALL SELECT patient_id,visit_id,{val} FROM bench_bh WHERE field_id=1 AND {val}>18',())
    queries['W1','c']=('SELECT field_id,value_numeric,value_boolean,value_text,value_json FROM bench_c WHERE visit_id=%s',(visit,))
    queries['W2','c']=('SELECT observed_at,value_numeric FROM bench_c WHERE patient_id=%s AND field_id=1 ORDER BY observed_at DESC',(p,))
    queries['W3','c']=('SELECT patient_id,visit_id,value_numeric FROM bench_c WHERE field_id=1 AND value_numeric>18',())
    for w in ['W2','W3']:
        expected=sorted(execute(*queries[w,'a']))
        for t in ['ap','b','c']: assert sorted(execute(*queries[w,t]))==expected,(w,t)
    a=json.loads(execute(*queries['W1','a'])[0][0]); assert a==json.loads(execute(*queries['W1','ap'])[0][0]); typed=execute(*queries['W1','c']); assert {keys[f-1]:int(n) if n is not None else bool(b) if b is not None else s if s is not None else json.loads(j) for f,n,b,s,j in typed}==a
    print('Read equivalence checks passed')
    results=[]; raw=[]
    def record(w,t,times,count):
        ordered=sorted(times); results.append([w,t,count,statistics.mean(times),statistics.median(times),ordered[int(.95*len(times)+.999999)-1],statistics.stdev(times)])
        raw.extend((w,t,i+1,x) for i,x in enumerate(times))
        print(w,t,'median ms',round(statistics.median(times),3),'rows',count)
    with open(folder / 'plans.txt','w') as f:
        for (w,t),(sql,args) in queries.items():
            f.write(f'\n{w} {t}\n'+ '\n'.join(str(x[0]) for x in execute('EXPLAIN ANALYZE '+sql,args))+'\n')
            execute(sql,args)
        samples=defaultdict(list); counts={}
        for _ in range(RUNS):
            order=list(queries); rng.shuffle(order)
            for k in order:
                start=time.perf_counter_ns(); data=execute(*queries[k]); samples[k].append((time.perf_counter_ns()-start)/1e6); counts[k]=len(data)
        for (w,t),times in samples.items(): record(w,t,times,counts[w,t])
    c.commit()
    # Measure committed complete five-field follow-up writes, using the same records in every pattern.
    write_samples=defaultdict(list)
    for p in range(1,min(N,RUNS)+1):
        a,b,typed=rows(make(p,V+1)); order=['a','ap','b','c']; rng.shuffle(order)
        for t in order:
            start=time.perf_counter_ns()
            if t in ['a','ap']: q.execute(ins[t],a)
            elif t=='c': q.executemany(ins[t],typed)
            else: q.executemany(ins[t]+' ON DUPLICATE KEY UPDATE visit_id=VALUES(visit_id), observed_at=VALUES(observed_at), val=VALUES(val)',b)
            c.commit(); write_samples[t].append((time.perf_counter_ns()-start)/1e6)
    for t,times in write_samples.items():
        if len(times)>=2: record('W4',t,times,5)
    for t in ins: execute('ANALYZE TABLE bench_'+t)
    execute('SET SESSION information_schema_stats_expiry=0')
    storage=execute("SELECT TABLE_NAME,DATA_LENGTH,INDEX_LENGTH FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('bench_a','bench_ap','bench_b','bench_bh','bench_c')")
    for name,d,i in storage: print(name,'allocated MiB',round((d+i)/1048576,3))
    for name,header,data in [('results.csv',['workload','pattern','rows_or_fields','mean_ms','median_ms','p95_ms','sd_ms'],results),('raw.csv',['workload','pattern','run','ms'],raw),('storage.csv',['table','data_bytes','index_bytes'],storage)]:
        with open(folder / name,'w',newline='') as f: writer=csv.writer(f); writer.writerow(header); writer.writerows(data)
    c.close()


def dynamic(k, folder):
    """Sparse numeric fields: 2000 patients, 10 visits, 5 assigned fields each.
    JSON indexes only the selected target field; EAV reuses its generic index.
    """
    folder.mkdir(parents=True, exist_ok=True)
    c=mysql.connector.connect(**CONFIG,database='clinic_bench')
    q=c.cursor(buffered=True)
    def run(sql,args=()):
        q.execute(sql,args)
        return q.fetchall() if q.with_rows else []
    for t in ('dyn_json','dyn_eav'):
        run('DROP TABLE IF EXISTS '+t)
    run('CREATE TABLE dyn_json (visit_id INT PRIMARY KEY, patient_id INT NOT NULL, answers JSON NOT NULL, INDEX ix_patient(patient_id,visit_id)) ENGINE=InnoDB')
    run('CREATE TABLE dyn_eav (visit_id INT NOT NULL, patient_id INT NOT NULL, field_id INT NOT NULL, val INT NOT NULL, PRIMARY KEY(visit_id,field_id), INDEX ix_range(field_id,val), INDEX ix_trend(patient_id,field_id,visit_id)) ENGINE=InnoDB')
    rng=random.Random(42)
    for start in range(1,2001,100):
        a=[]; b=[]
        for patient in range(start,start+100):
            fields=rng.sample(range(1,k+1),5)
            for v in range(10):
                visit=(patient-1)*10+v+1
                values={f:rng.randrange(100) for f in fields}
                a.append((visit,patient,json.dumps({f'f{f}':x for f,x in values.items()})))
                b.extend((visit,patient,f,x) for f,x in values.items())
        q.executemany('INSERT INTO dyn_json VALUES (%s,%s,%s)',a)
        q.executemany('INSERT INTO dyn_eav VALUES (%s,%s,%s,%s)',b)
        c.commit()
    # Introduce an entirely new field on existing visits (same logical changes).
    target=k+1
    path=f'$.f{target}'
    run('UPDATE dyn_json SET answers=JSON_SET(answers,%s,MOD(visit_id,100)) WHERE MOD(patient_id,10)=0',(path,))
    run('INSERT INTO dyn_eav SELECT visit_id,patient_id,%s,MOD(visit_id,100) FROM dyn_json WHERE MOD(patient_id,10)=0',(target,))
    c.commit()
    expr=f"CAST(JSON_UNQUOTE(JSON_EXTRACT(answers,'{path}')) AS SIGNED)"
    queries={'json_scan':f'SELECT visit_id,patient_id,{expr} FROM dyn_json WHERE {expr}>{THRESHOLD}', 'eav':f'SELECT visit_id,patient_id,val FROM dyn_eav WHERE field_id={target} AND val>{THRESHOLD}'}
    expected=sorted(run(queries['json_scan']))
    assert sorted(run(queries['eav']))==expected
    results=[]
    with open(folder/'raw.csv','w',newline='') as f:
        csv.writer(f).writerow(['pattern','run','ms'])
    def measure(name,sql):
        run(sql); times=[]
        for _ in range(30):
            start=time.perf_counter_ns(); run(sql); times.append((time.perf_counter_ns()-start)/1e6)
        with open(folder/'raw.csv','a',newline='') as f:
            csv.writer(f).writerows((name,i,ms) for i,ms in enumerate(times,1))
        results.append((name,statistics.median(times),statistics.mean(times),len(expected)))
        with open(folder/'plans.txt','a') as f:
            f.write(name+'\n'+'\n'.join(str(x[0]) for x in run('EXPLAIN ANALYZE '+sql))+'\n')
    for name,sql in queries.items(): measure(name,sql)
    c.commit()
    start=time.perf_counter_ns()
    run(f'ALTER TABLE dyn_json ADD COLUMN new_metric INT GENERATED ALWAYS AS ({expr}) VIRTUAL, ADD INDEX ix_new_metric(new_metric)')
    ddl_ms=(time.perf_counter_ns()-start)/1e6
    sql=f'SELECT visit_id,patient_id,new_metric FROM dyn_json WHERE new_metric>{THRESHOLD}'
    assert sorted(run(sql))==expected
    measure('json_indexed',sql)
    run('ANALYZE TABLE dyn_json,dyn_eav')
    run('SET SESSION information_schema_stats_expiry=0')
    storage=run("SELECT TABLE_NAME,DATA_LENGTH,INDEX_LENGTH FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('dyn_json','dyn_eav')")
    for name,head,data in [('results.csv',['pattern','median_ms','mean_ms','rows'],results),('index_creation.csv',['pattern','ddl_ms'],[('json',ddl_ms),('eav','N/A')]),('storage.csv',['table','data_bytes','index_bytes'],storage)]:
        with open(folder/name,'w',newline='') as f:
            w=csv.writer(f); w.writerow(head); w.writerows(data)
    print('Dynamic fields',k,'results',results,'JSON index build ms',ddl_ms,flush=True)
    c.close()

if __name__=='__main__':
    c=mysql.connector.connect(**CONFIG)
    q=c.cursor(); q.execute('CREATE DATABASE IF NOT EXISTS clinic_bench'); c.close()
    OUT.mkdir(parents=True,exist_ok=True)
    if RUN_CORE:
        for patients,visits in SCALES:
            print(f'\n=== {patients} patients x {visits} visits ===',flush=True)
            original(patients,visits,OUT/f'core_{patients}_{visits}')
    for k in FIELD_COUNTS:
        print(f'\n=== Dynamic catalog: {k} fields ===',flush=True)
        dynamic(k,OUT/f'dynamic_{k}')
    print('Finished. Results:',OUT)
