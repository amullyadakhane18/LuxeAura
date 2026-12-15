import { Component, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { JewelleryService } from '../../services/jewellery.service';
import { isOutOfStock as checkIsOutOfStock } from '../../services/cart-storage.utils';

@Component({
  selector: 'app-product-modal',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './product-modal.component.html',
  styleUrl: './product-modal.component.css'
})
export class ProductModalComponent {
  private readonly jewelleryService = inject(JewelleryService);

  readonly product = computed(() => {
    const active = this.jewelleryService.activeProductModal();
    if (!active) return null;
    return this.jewelleryService.getProductById(active.id) || active;
  });

  readonly isOutOfStock = computed(() => {
    const p = this.product();
    return p ? checkIsOutOfStock(p) : false;
  });

  close() {
    this.jewelleryService.closeProductModal();
  }

  toggleCurate() {
    const p = this.product();
    if (p) {
      this.jewelleryService.toggleCurated(p.title);
    }
  }

  isCurated(): boolean {
    const p = this.product();
    return p ? this.jewelleryService.isCurated(p.title) : false;
  }

  openAppointment() {
    this.close();
    this.jewelleryService.openAppointmentModal();
  }
}
