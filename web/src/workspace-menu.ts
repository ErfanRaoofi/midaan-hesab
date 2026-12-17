import {Component,EventEmitter,Input,Output} from '@angular/core';
import {overview} from './navigation';
import type {MenuGroup,MenuItem} from './navigation';

@Component({selector:'m-workspace-menu',template:`
<nav aria-label="منوی اصلی" class="workspace-menu">
 <button class="nav-btn" type="button" [class.active]="pageId===overview.page.id"
   [attr.aria-current]="pageId===overview.page.id?'page':null" (click)="select.emit({entry:overview,group:''})">
  <span aria-hidden="true" class="nav-icon">{{overview.page.icon}}</span>{{overview.name}}
 </button>
 <ul class="nav-groups">
 @for(group of groups;track group.id){
  <li>
   <button class="nav-btn nav-group-toggle" type="button" [class.current-group]="activeGroup===group.id"
     [attr.aria-expanded]="expanded===group.id" [attr.aria-controls]="'menu-section-'+group.id"
     (click)="expandedChange.emit(expanded===group.id?'':group.id)">
    <span aria-hidden="true" class="nav-icon">{{group.icon}}</span><span>{{group.name}}</span>
    <svg aria-hidden="true" focusable="false" class="nav-chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor"
      stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path [attr.d]="expanded===group.id?'M4 6l4 4 4-4':'M10 4l-4 4 4 4'"/></svg>
   </button>
   <ul class="nav-children" [id]="'menu-section-'+group.id" [hidden]="expanded!==group.id" [attr.aria-label]="group.name">
    @for(entry of group.items;track entry.name){
     <li><button class="nav-btn nav-child" type="button" [class.active]="isCurrent(entry,group.id)"
       [attr.aria-current]="isCurrent(entry,group.id)?'page':null" (click)="select.emit({entry,group:group.id})">
      <span class="nav-child-mark" aria-hidden="true">{{entry.action?'＋':'•'}}</span>{{entry.name}}
     </button></li>
    }
   </ul>
  </li>
 }
 </ul>
</nav>`})
export class WorkspaceMenu {
 @Input({required:true}) groups:MenuGroup[]=[];
 @Input() pageId='';
 @Input() expanded='';
 @Input() activeGroup='';
 @Output() expandedChange=new EventEmitter<string>();
 @Output() select=new EventEmitter<{entry:MenuItem;group:string}>();
 readonly overview=overview;
 isCurrent(entry:MenuItem,group:string){return !entry.action&&this.activeGroup===group&&this.pageId===entry.page.id;}
}
