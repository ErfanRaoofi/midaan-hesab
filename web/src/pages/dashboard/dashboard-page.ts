import { Component } from '@angular/core';
import { WorkspaceDashboard } from '../workspace-dashboard';
import { PageHost } from '../page-host';

@Component({
  selector: 'm-dashboard-page',
  imports: [WorkspaceDashboard],
  templateUrl: './dashboard-page.html',
})
export class DashboardPage extends PageHost {}
