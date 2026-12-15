import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule, Router } from '@angular/router';
import { JewelleryService } from '../../services/jewellery.service';
import { Collection } from '../../models/jewellery.model';

@Component({
  selector: 'app-collections-section',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './collections-section.component.html',
  styleUrl: './collections-section.component.css'
})
export class CollectionsSectionComponent {
  private readonly jewelleryService = inject(JewelleryService);
  private readonly router = inject(Router);

  readonly collections = this.jewelleryService.collections;

  navigateTo(route: string): void {
    this.router.navigateByUrl(route).then(() => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  scrollToCreations(): void {
    const el = document.getElementById('featured-creations');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  }
}
