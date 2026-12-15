import { Component, input } from '@angular/core';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-admin-stat-card',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './stat-card.component.html',
  styleUrl: './stat-card.component.css'
})
export class AdminStatCardComponent {
  title = input.required<string>();
  value = input.required<number | string>();
  icon = input.required<string>();
  subtitle = input<string>('');
  trend = input<string>('');
  accent = input<'gold' | 'emerald' | 'amber' | 'slate' | 'rose'>('gold');
}
