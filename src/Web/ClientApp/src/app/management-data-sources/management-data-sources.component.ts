import { Component, signal } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { AddDataSourcesComponent } from '../add-data-sources/add-data-sources.component';

@Component({
  selector: 'app-management-data-sources',
  standalone: true,
  imports: [ButtonModule, AddDataSourcesComponent],
  templateUrl: './management-data-sources.component.html',
  styleUrl: './management-data-sources.component.scss'
})
export class ManagementDataSourcesComponent {
  readonly addDialogVisible = signal(false);

  openAddDialog(): void {
    this.addDialogVisible.set(true);
  }

  closeAddDialog(): void {
    this.addDialogVisible.set(false);
  }

  onSourceSaved(_sourceId: number): void {
  }
}
