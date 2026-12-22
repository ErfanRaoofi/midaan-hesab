import { PendingButton } from '../../ui/pending';
import { Component } from '@angular/core';
import { Icon } from '../../ui/icon';
import { PageHost } from '../page-host';

@Component({
  selector: 'm-bank-statement-page',
  imports: [PendingButton, Icon],
  templateUrl: './bank-statement-page.html',
})
export class BankStatementPage extends PageHost {}
