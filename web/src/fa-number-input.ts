import {Directive, ElementRef, forwardRef, Input} from '@angular/core';
import {ControlValueAccessor, NG_VALUE_ACCESSOR} from '@angular/forms';
import {inputDigits} from './locale';

@Directive({
 selector:'input[faNumber]',
 providers:[{provide:NG_VALUE_ACCESSOR,useExisting:forwardRef(()=>FaNumberInput),multi:true}],
 host:{
  '(input)':'read($event)',
  '(compositionstart)':'composing=true',
  '(compositionend)':'endComposition($event)',
  '(blur)':'onTouched()'
 }
})
export class FaNumberInput implements ControlValueAccessor {
 @Input() faNumber:''|'identifier'='';
 composing=false;
 private onChange:(value:string)=>void=()=>{};
 onTouched:()=>void=()=>{};
 constructor(private readonly element:ElementRef<HTMLInputElement>){}
 private get input(){return this.element.nativeElement;}
 writeValue(value:unknown){this.input.value=inputDigits(value,this.faNumber!=='identifier');}
 registerOnChange(fn:(value:string)=>void){this.onChange=fn;}
 registerOnTouched(fn:()=>void){this.onTouched=fn;}
 setDisabledState(disabled:boolean){this.input.disabled=disabled;}
 endComposition(event:Event){this.composing=false;this.read(event);}
 read(event:Event){
  if(this.composing||(event as InputEvent).isComposing)return;
  const el=this.input;
  const value=inputDigits(el.value,this.faNumber!=='identifier');
  if(value!==el.value){
   const start=el.selectionStart,end=el.selectionEnd,direction=el.selectionDirection;
   el.value=value;
   // The digit and decimal substitutions preserve character offsets, including mid-field edits.
   if(start!==null&&end!==null)el.setSelectionRange(start,end,direction??'none');
  }
  this.onChange(value);
 }
}
