import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Select } from '../../ui/select';
import { Icon } from '../../ui/icon';
import { PageHost } from '../page-host';

@Component({
  selector: 'm-settings-page',
  imports: [FormsModule, Select, Icon],
  templateUrl: './settings-page.html',
})
export class SettingsPage extends PageHost {}
