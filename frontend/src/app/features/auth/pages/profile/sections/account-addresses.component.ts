import { Component, EventEmitter, Input, Output, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { AbstractControl, FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { AddressType, CustomerAddress } from '../../../models/account.model';
import { CustomerUser } from '../../../models/auth.model';
import { CustomerAccountService } from '../../../services/customer-account.service';

const INDIAN_STATES: string[] = [
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chhattisgarh',
  'Delhi',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jammu and Kashmir',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Ladakh',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Puducherry',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal'
];

@Component({
  selector: 'app-account-addresses',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule],
  templateUrl: './account-addresses.component.html',
  styleUrls: ['../account-sections.css', './account-addresses.component.css']
})
export class AccountAddressesComponent {
  private readonly fb = inject(FormBuilder);
  private readonly accountService = inject(CustomerAccountService);

  @Input() addresses: CustomerAddress[] = [];
  @Input() profile: CustomerUser | null = null;

  @Output() requestDelete = new EventEmitter<CustomerAddress>();

  readonly indianStates = INDIAN_STATES;
  readonly addressTypes: AddressType[] = ['Home', 'Work', 'Other'];

  readonly isFormOpen = signal<boolean>(false);
  readonly editingId = signal<string | null>(null);
  readonly isSaving = signal<boolean>(false);

  readonly addressForm = this.fb.nonNullable.group({
    fullName: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(80)]],
    mobile: ['', [Validators.required, Validators.pattern(/^[6-9]\d{9}$/)]],
    houseFlat: ['', [Validators.required, Validators.minLength(1), Validators.maxLength(120)]],
    streetArea: ['', [Validators.required, Validators.minLength(3), Validators.maxLength(160)]],
    landmark: ['', [Validators.maxLength(120)]],
    city: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(80)]],
    state: ['', [Validators.required]],
    pinCode: ['', [Validators.required, Validators.pattern(/^[1-9]\d{5}$/)]],
    addressType: ['Home' as AddressType, [Validators.required]],
    isDefault: [false]
  });

  openNewForm(): void {
    this.editingId.set(null);
    this.addressForm.reset({
      fullName: this.profile?.name || '',
      mobile: this.profile?.mobile || '',
      houseFlat: '',
      streetArea: '',
      landmark: '',
      city: '',
      state: '',
      pinCode: '',
      addressType: 'Home',
      isDefault: this.addresses.length === 0
    });
    this.isFormOpen.set(true);
  }

  openEditForm(address: CustomerAddress): void {
    this.editingId.set(address.id);
    this.addressForm.reset({
      fullName: address.fullName,
      mobile: address.mobile,
      houseFlat: address.houseFlat,
      streetArea: address.streetArea,
      landmark: address.landmark || '',
      city: address.city,
      state: address.state,
      pinCode: address.pinCode,
      addressType: address.addressType,
      isDefault: address.isDefault
    });
    this.isFormOpen.set(true);
  }

  cancelForm(): void {
    this.isFormOpen.set(false);
    this.editingId.set(null);
    this.addressForm.markAsPristine();
    this.addressForm.markAsUntouched();
  }

  submitForm(): void {
    this.addressForm.markAllAsTouched();
    if (this.addressForm.invalid) {
      this.accountService.showToast('Please complete all required address fields.', 'error');
      return;
    }

    this.isSaving.set(true);
    const val = this.addressForm.getRawValue();
    const id = this.editingId();

    if (id) {
      this.accountService.updateAddress(id, val);
      this.accountService.showToast('Delivery address updated.', 'success');
    } else {
      this.accountService.addAddress(val);
      this.accountService.showToast('New delivery address saved.', 'success');
    }

    this.isSaving.set(false);
    this.isFormOpen.set(false);
    this.editingId.set(null);
  }

  setDefault(address: CustomerAddress): void {
    this.accountService.setDefaultAddress(address.id);
    this.accountService.showToast('Default delivery address updated.', 'success');
  }

  hasError(fieldName: string): boolean {
    const control: AbstractControl | null = this.addressForm.get(fieldName);
    return !!control && control.invalid && (control.dirty || control.touched);
  }
}
