import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { DiscountType, HeldCart, Product, ProductUnit } from '@shared/types';

export interface CartLine {
  productId: number;
  barcode: string;
  name: string;
  unit: ProductUnit;
  unitPrice: number;
  originalPrice: number;
  stockQty: number;
  quantity: number;
  priceChangedNotice?: boolean;
}

interface CartState {
  items: CartLine[];
  discountType: DiscountType;
  discountValue: number;
  customerName: string;
  customerPhone: string;
  addOrIncrementProduct: (product: Product, qtyDelta?: number) => void;
  updateQuantity: (productId: number, quantity: number) => void;
  removeItem: (productId: number) => void;
  setDiscount: (type: DiscountType, value: number) => void;
  setCustomer: (name: string, phone: string) => void;
  loadFromHeldCart: (cart: HeldCart) => void;
  acknowledgePriceUpdate: (productId: number, newPrice: number) => void;
  clearCart: () => void;
}

export const useCartStore = create<CartState>()(
  persist(
    (set) => ({
      items: [],
      discountType: 'PERCENT',
      discountValue: 0,
      customerName: '',
      customerPhone: '',

      addOrIncrementProduct: (product, qtyDelta = 1) =>
        set((state) => {
          const existing = state.items.find((i) => i.productId === product.id);
          if (existing) {
            const priceChanged = existing.unitPrice !== product.selling_price;
            return {
              items: state.items.map((i) =>
                i.productId === product.id
                  ? {
                      ...i,
                      quantity: Number((i.quantity + qtyDelta).toFixed(3)),
                      stockQty: product.stock_qty,
                      unitPrice: product.selling_price,
                      priceChangedNotice: priceChanged || i.priceChangedNotice,
                    }
                  : i
              ),
            };
          }
          return {
            items: [
              ...state.items,
              {
                productId: product.id,
                barcode: product.barcode,
                name: product.name,
                unit: product.unit,
                unitPrice: product.selling_price,
                originalPrice: product.selling_price,
                stockQty: product.stock_qty,
                quantity: qtyDelta,
              },
            ],
          };
        }),

      updateQuantity: (productId, quantity) =>
        set((state) => {
          if (quantity <= 0 || !Number.isFinite(quantity)) {
            return { items: state.items.filter((i) => i.productId !== productId) };
          }
          return {
            items: state.items.map((i) =>
              i.productId === productId ? { ...i, quantity: Number(quantity.toFixed(3)) } : i
            ),
          };
        }),

      removeItem: (productId) =>
        set((state) => ({
          items: state.items.filter((i) => i.productId !== productId),
        })),

      setDiscount: (discountType, discountValue) =>
        set({
          discountType,
          discountValue: Number.isFinite(discountValue) && discountValue >= 0 ? discountValue : 0,
        }),

      setCustomer: (customerName, customerPhone) => set({ customerName, customerPhone }),

      loadFromHeldCart: (cart) =>
        set({
          items: cart.items.map((item) => ({
            productId: item.productId,
            barcode: item.barcode,
            name: item.name,
            unit: item.unit,
            unitPrice: item.unitPrice,
            originalPrice: item.unitPrice,
            stockQty: 9999,
            quantity: item.quantity,
          })),
          discountType: cart.discount_type,
          discountValue: cart.discount_value,
          customerName: cart.customer_name || '',
          customerPhone: cart.customer_phone || '',
        }),

      acknowledgePriceUpdate: (productId, newPrice) =>
        set((state) => ({
          items: state.items.map((i) =>
            i.productId === productId
              ? { ...i, unitPrice: newPrice, originalPrice: newPrice, priceChangedNotice: false }
              : i
          ),
        })),

      clearCart: () =>
        set({
          items: [],
          discountType: 'PERCENT',
          discountValue: 0,
          customerName: '',
          customerPhone: '',
        }),
    }),
    {
      name: 'shopscan-cart-v1',
    }
  )
);
