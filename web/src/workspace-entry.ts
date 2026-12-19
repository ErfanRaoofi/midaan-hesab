import {Component,ElementRef,EventEmitter,Input,OnChanges,Output,SimpleChanges,ViewChild} from '@angular/core';
import {FormsModule} from '@angular/forms';

export type WorkspaceIdentity={
 id:number;username:string;platformAdmin:boolean;
 organization:null|{id:string;name:string;role:string};
 period:null|{id:string|null;mode:'work'|'archive';name:string};
 contextToken:string|null;
};
export type OrganizationChoice={id:string;name:string;role:string};
export type YearCatalog={
 years:{id:string;name:string;starts_on:string;ends_on:string;state:string}[];
 status:{usable:boolean;id:string|null;enforced:boolean};
 canSetup:boolean;
};
export type WorkspaceMember={username:string;role:string};
type Credentials={mode:'login'|'register';username:string;password:string};
type Year=YearCatalog['years'][number];
type YearMode='work'|'archive'|'unavailable';

@Component({
 selector:'m-workspace-entry',imports:[FormsModule],templateUrl:'./workspace-entry.html',styleUrl:'./workspace-entry.css'
})
export class WorkspaceEntry implements OnChanges{
 @Input() user:WorkspaceIdentity|null=null;
 @Input() organizations:OrganizationChoice[]=[];
 @Input() catalog:YearCatalog|null=null;
 @Input() pilot=false;
 @Input() busy=false;
 @Input() error='';
 @Output() authenticate=new EventEmitter<Credentials>();
 @Output() pickOrganization=new EventEmitter<string>();
 @Output() pickYear=new EventEmitter<string|null>();
 @Output() owner=new EventEmitter<void>();
 @Output() back=new EventEmitter<void>();
 @Output() signOut=new EventEmitter<void>();
 mode:Credentials['mode']='login';
 username='';
 password='';
 orgSearch='';
 @ViewChild('selectionTitle') selectionTitle?:ElementRef<HTMLHeadingElement>;
 private readonly numbers=new Intl.NumberFormat('fa-IR');
 private lastStep=1;

 ngOnChanges(changes:SimpleChanges){
  if(changes['user']&&this.step!==this.lastStep){
   this.lastStep=this.step;
   this.orgSearch='';
   if(this.step>1)requestAnimationFrame(()=>{
    if(this.lastStep===this.step&&this.step>1)this.selectionTitle?.nativeElement.focus();
   });
  }
 }
 number(value:number){return this.numbers.format(value);}
 persianDigits(value:string){return value.replace(/[0-9]/g,d=>'۰۱۲۳۴۵۶۷۸۹'[Number(d)]);}
 initial(value:string){return Array.from(value)[0]?.toUpperCase()||'؟';}
 private normalized(value:string){return value.trim().toLowerCase().replace(/ي/g,'ی').replace(/ك/g,'ک');}
 get visibleOrganizations(){
  const q=this.normalized(this.orgSearch);
  return q&&this.organizations.length>4?this.organizations.filter(o=>this.normalized(o.name).includes(q)):this.organizations;
 }
 get orderedYears(){
  const priority={work:0,archive:1,unavailable:2};
  return [...(this.catalog?.years??[])].sort((a,b)=>priority[this.yearMode(a)]-priority[this.yearMode(b)]);
 }

 readonly roles=[
  {id:'admin',label:'مدیر'},
  {id:'accountant',label:'حسابدار'},
  {id:'seller',label:'فروشنده'},
  {id:'warehouse',label:'انباردار'}
 ];
 private readonly dateFormat=new Intl.DateTimeFormat('fa-IR-u-ca-persian',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});

 get step(){return !this.user?1:!this.user.organization?2:3;}
 roleLabel(role:string){return this.roles.find(x=>x.id===role)?.label??role;}
 yearMode(year:Year):YearMode{
  if(this.catalog?.status.usable&&String(this.catalog.status.id)===String(year.id))return 'work';
  const role=this.user?.organization?.role;
  if((role==='admin'||role==='accountant')&&['fiscal_closed','closed'].includes(year.state))return 'archive';
  return 'unavailable';
 }
 stateLabel(year:Year){
  if(this.yearMode(year)==='work')return 'فعال برای ثبت';
  if(['fiscal_closed','closed'].includes(year.state))return 'بسته‌شده';
  if(['fiscal_active','active'].includes(year.state))return 'خارج از بازهٔ ثبت';
  return 'در انتظار فعال‌سازی';
 }
 date(value:string){
  const date=new Date(value+'T12:00:00Z');
  return Number.isNaN(date.valueOf())?value:this.dateFormat.format(date);
 }
 toggleMode(){if(!this.busy){this.mode=this.mode==='login'?'register':'login';this.password='';}}
 sendCredentials(){
  const username=this.username.trim();
  if(this.busy||!username||!this.password)return;
  this.authenticate.emit({mode:this.mode,username,password:this.password});
 }
}
