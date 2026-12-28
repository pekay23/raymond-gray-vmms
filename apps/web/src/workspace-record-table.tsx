import { Fragment,useState,type ReactNode } from 'react';

type Column<T>={label:string;render:(item:T)=>ReactNode};

export function WorkspaceRecordTable<T>({caption,columns,items,rowKey,details,detailLabel,searchText}:{
 caption:string;columns:Column<T>[];items:T[];rowKey:(item:T)=>string;
 details:(item:T)=>ReactNode;detailLabel:(item:T)=>string;searchText:(item:T)=>string;
}) {
 const [selected,setSelected]=useState<string|null>(null),[search,setSearch]=useState('');
 const query=search.trim().toLocaleLowerCase();
 const filtered=items.filter(item=>searchText(item).toLocaleLowerCase().includes(query));
 return <div className="record-table-wrap">
  <div className="record-table-toolbar">
   <label className="record-table-search">Filter this page
    <input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search visible records"/>
   </label>
   <span className="text-sm text-zinc-600" role="status">{filtered.length} of {items.length} records</span>
  </div>
  <table className="record-table">
   <caption className="sr-only">{caption}</caption>
   <thead><tr>{columns.map(c=><th key={c.label} scope="col">{c.label}</th>)}<th scope="col">Action</th></tr></thead>
   <tbody>{filtered.map(item=>{
    const key=rowKey(item),open=selected===key;
    return <Fragment key={key}>
     <tr className={open?'record-row-selected':undefined}>
      {columns.map(c=><td key={c.label} data-label={c.label}>{c.render(item)}</td>)}
      <td data-label="Action"><button type="button" className="record-detail-button" aria-expanded={open}
       aria-label={`${open?'Close':'View'} details for ${detailLabel(item)}`}
       onClick={()=>setSelected(open?null:key)}>{open?'Close details':'View details'}</button></td>
     </tr>
     {open&&<tr className="record-detail-row"><td colSpan={columns.length+1}>{details(item)}</td></tr>}
    </Fragment>;
   })}</tbody>
  </table>
  {!filtered.length&&<p className="p-4 text-sm text-zinc-600">No records match this filter.</p>}
 </div>;
}

export function StatusPill({children,tone='neutral'}:{children:ReactNode;tone?:'neutral'|'good'|'attention'}) {
 return <span className={`record-status record-status-${tone}`}>{children}</span>;
}
