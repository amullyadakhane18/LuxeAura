import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';

@Component({
  selector: 'app-auth-layout',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './auth-layout.component.html',
  styleUrl: './auth-layout.component.css'
})
export class AuthLayoutComponent {
  @Input() breadcrumbLabel = 'Account';
  @Input() kicker = 'MAISON LUXEAURA';
  @Input() title = '';
  @Input() subtitle = '';
  @Input() imageSrc = '/images/products/neck-01.jpg';
  @Input() imageAlt = 'LuxeAura fine handcrafted Indian gold and diamond jewellery';
  @Input() visualEyebrow = 'JAIPUR & NEW DELHI ATELIERS';
  @Input() visualQuote = 'Heirlooms crafted in BIS 916 hallmarked gold and GIA-certified diamonds.';
}
