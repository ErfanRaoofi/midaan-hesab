import {Component,EventEmitter,Input,Output} from '@angular/core';
import {amountWords,displayAmount,displayInteger,unitName} from './locale';
import type {CurrencyUnit} from './locale';
import type {Page} from './config';

type Daily={day:string;amount:string};
type Stock={id:string;name:string;grams:string};
type Invoice={id:string;buyer:string;total:string;at:string};
export type DashboardData={
 day:string;day_closed:boolean;shift_open:boolean;invoices:string|null;gross:string|null;due:string|null;
 stock_g:string;open_lots:string;trend:Daily[]|null;recent:Invoice[]|null;products:Stock[];
};
const timeZone='Asia/Tehran';
const dayFormat=new Intl.DateTimeFormat('fa-IR-u-ca-persian',{day:'numeric',month:'long',weekday:'long',timeZone});
const shortDay=new Intl.DateTimeFormat('fa-IR-u-ca-persian',{day:'numeric',month:'short',timeZone});
const clockFormat=new Intl.DateTimeFormat('fa-IR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone});
const weightFormat=new Intl.NumberFormat('fa-IR',{maximumFractionDigits:3});
const dateAtNoon=(day:string)=>new Date(day+'T12:00:00Z');

@Component({selector:'m-workspace-dashboard',templateUrl:'./workspace-dashboard.html'})
export class WorkspaceDashboard {
 @Input() data:DashboardData|null=null;
 @Input() pages:Page[]=[];
 @Input() unit:CurrencyUnit='rial';
 @Input() showWords=true;
 @Input() role='';
 @Input() loading=false;
 @Input() error='';
 @Output() settings=new EventEmitter<void>();
 @Output() refresh=new EventEmitter<void>();
 @Output() navigate=new EventEmitter<string>();
 @Output() sale=new EventEmitter<void>();
 @Output() invoice=new EventEmitter<string>();
 period=7;
 get currency(){return unitName(this.unit);}
 get hasSales(){return this.data?.gross!=null&&this.data.due!=null;}
 get canEnterSale(){return this.pages.some(p=>p.id==='invoices')&&!this.data?.day_closed;}
 get bars(){
  const data=this.data?.trend?.slice(-this.period)??[];
  const peak=Math.max(1,...data.map(day=>Number(day.amount)));
  return data.map(day=>({...day,percent:Number(day.amount)/peak*100}));
 }
 id(value:string|null|undefined){return displayInteger(value??'0');}
 shortDate(value:string){return shortDay.format(dateAtNoon(value));}
 fullDate(value:string){return dayFormat.format(dateAtNoon(value));}
 time(value:string){return clockFormat.format(new Date(value));}
 money(value:string|null|undefined){return displayAmount(value??'0',this.unit);}
 words(value:string|null|undefined){return amountWords(value??'0',this.unit);}
 weight(value:string){return weightFormat.format(Number(value)/1000);}
 stockPercent(value:string){return 100*Number(value)/Math.max(1,Number(this.data?.stock_g??0));}
}
