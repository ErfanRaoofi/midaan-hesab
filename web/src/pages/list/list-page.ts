import { PendingButton, Loading } from '../../ui/pending';
import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { FaNumberInput } from '../../ui/fa-number-input';
import { Select } from '../../ui/select';
import { MultiSelect } from '../../ui/multi-select';
import { Icon } from '../../ui/icon';
import { PageHost } from '../page-host';

@Component({
  selector: 'm-list-page',
  imports: [PendingButton, Loading, FormsModule, FaNumberInput, Select, MultiSelect, Icon],
  templateUrl: './list-page.html',
})
export class ListPage extends PageHost {}
