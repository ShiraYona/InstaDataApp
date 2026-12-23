import { DecimalPipe } from '@angular/common';
import { Component, Input } from '@angular/core';
import { MetricCard } from '../shared/models/controlPanel/MetricCard';

@Component({
  selector: 'app-preview-cube',
  standalone: true,
  imports: [DecimalPipe],
  templateUrl: './preview-cube.component.html',
  styleUrl: './preview-cube.component.scss'
})
export class PreviewCubeComponent {
  @Input() card: MetricCard | null = null;
  @Input() columns = 1;
}
