export type UserRow = {id:number;name:string;email:string;password_hash:string;role:'customer'|'admin'};
export type OrderRow = {id:number;user_id:number;name:string;product_id:string;product_name:string;quantity:number;unit_price:number;pickup_date:string;time:string;status:'Disiapkan'|'Siap diambil'|'Selesai';request_key:string;created_at:string};
declare global { namespace Express { interface Request { user?: UserRow } } }
