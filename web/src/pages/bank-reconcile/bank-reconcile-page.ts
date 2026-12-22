import { Component } from '@angular/core';
import { Icon } from '../../ui/icon';
import { PageHost } from '../page-host';

@Component({
  selector: 'm-bank-reconcile-page',
  imports: [Icon],
  templateUrl: './bank-reconcile-page.html',
})
export class BankReconcilePage extends PageHost {}
