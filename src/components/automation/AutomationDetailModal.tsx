import React, { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { 
  CheckCircle2, 
  AlertCircle, 
  MapPin, 
  Gift, 
  CreditCard,
  Package,
  Truck,
  Calendar
} from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { formatHeldFundsStatus, giftOrderTiming } from '@/lib/giftTiming';
import { assessReservation } from '@/lib/reservedFunds';
import { externalStoreUrl, openExternalStore, WALLET_CHECKOUT_ENABLED } from '@/lib/middlewareLaunch';
import { getNextOccurrence } from '@/lib/dateUtils';
import { cleanName } from '@/lib/utils';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

interface AutomationDetailModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  recipient: {
    id: string;
    name: string;
    birthday: string | null;
    anniversary: string | null;
    default_gift_variant_id: string | null;
    preferred_gift_vibe: string | null;
    street: string | null;
    city: string | null;
    state: string | null;
    zip_code: string | null;
    scheduled_gifts?: Array<{
      id: string;
      automation_enabled: boolean;
      wallet_reserved: boolean;
      estimated_cost: number | null;
      payment_amount?: number | null;
      wallet_reservation_amount?: number | null;
      occasion_date: string;
      shopify_order_id: string | null;
      goody_order_id?: string | null;
      status: string | null;
      payment_status: string | null;
    }>;
  };
  walletBalance: number;
  onEditAddress: () => void;
  onEditGift: () => void;
}

export const AutomationDetailModal: React.FC<AutomationDetailModalProps> = ({
  open,
  onOpenChange,
  recipient,
  walletBalance,
  onEditAddress,
  onEditGift
}) => {
  const [isOrdering, setIsOrdering] = useState(false);

  const hasCompleteAddress = !!(recipient.street && recipient.city && recipient.state && recipient.zip_code);
  const hasGiftSelected = !!(recipient.default_gift_variant_id || recipient.preferred_gift_vibe);
  const isReady = hasCompleteAddress && hasGiftSelected;

  const occasionDate = recipient.birthday || recipient.anniversary;
  const occasionType = recipient.birthday ? 'Birthday' : 'Anniversary';
  const nextOccurrence = occasionDate ? getNextOccurrence(occasionDate) : new Date();
  
  const occasionIso = format(nextOccurrence, 'yyyy-MM-dd');
  const timing = giftOrderTiming(occasionIso);
  
  const automatedGift = recipient.scheduled_gifts?.find(g => g.automation_enabled);
  const isReserved = automatedGift?.wallet_reserved || automatedGift?.payment_status === 'paid';
  const isOrdered = !!automatedGift?.shopify_order_id || !!automatedGift?.goody_order_id || automatedGift?.status === 'ordered';
  const isDelivered = automatedGift?.status === 'delivered';
  const productPrice = Number(automatedGift?.payment_amount ?? automatedGift?.estimated_cost) || 0;
  const reservedAmount = Number(automatedGift?.wallet_reservation_amount) || 0;
  const assessment = assessReservation({
    productPrice,
    pendingReserved: reservedAmount,
    paymentStatus: automatedGift?.payment_status,
  });
  const canOrderNow = Boolean(automatedGift) && !isOrdered && (assessment.covered || automatedGift?.payment_status === 'paid');
  const holdLine = reservedAmount > 0
    ? formatHeldFundsStatus({
        amount: reservedAmount,
        recipientName: recipient.name,
        occasionDate: automatedGift?.occasion_date || occasionIso,
      })
    : null;

  const handleOrderNow = async () => {
    // PHASE-2 (wallet/checkout) disabled for middleware launch, see https://github.com/MicahCG/unwrapt/pull/120.
    if (!WALLET_CHECKOUT_ENABLED) return;
    if (!automatedGift) {
      toast.error('No automated gift found');
      return;
    }

    setIsOrdering(true);
    try {
      const { error } = await supabase.functions.invoke('process-gift-fulfillment', {
        body: { scheduledGiftId: automatedGift.id, manualTrigger: true }
      });

      if (error) throw error;

      toast.success(`Order placed for ${cleanName(recipient.name)}!`);
      onOpenChange(false);
      window.location.reload();
    } catch (error) {
      console.error('Error placing order:', error);
      toast.error('Failed to place order');
    } finally {
      setIsOrdering(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-[#FAF8F3] border-[#E4DCD2] max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display text-xl text-[#1A1A1A] flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-[#D2B887]/20 flex items-center justify-center">
              <span className="text-[#1A1A1A] font-medium">
                {cleanName(recipient.name).charAt(0)}
              </span>
            </div>
            <div>
              <div>{cleanName(recipient.name)}</div>
              <div className="text-sm font-normal text-[#1A1A1A]/60">
                {occasionType} • {occasionDate ? format(nextOccurrence, 'MMM d') : 'No date'}
              </div>
            </div>
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-5 pt-2">
          {/* Status Badge */}
          <div className="flex justify-center">
            {isReady ? (
              <Badge className="bg-emerald-100 text-emerald-700 border-0 px-4 py-1.5">
                <CheckCircle2 className="w-4 h-4 mr-2" />
                Ready to Go
              </Badge>
            ) : (
              <Badge className="bg-amber-100 text-amber-700 border-0 px-4 py-1.5">
                <AlertCircle className="w-4 h-4 mr-2" />
                Action Required
              </Badge>
            )}
          </div>

          {/* Checklist */}
          <div className="bg-[#EFE7DD] rounded-xl p-4 space-y-3">
            <h3 className="text-sm font-medium text-[#1A1A1A]">Automation Checklist</h3>
            
            {/* Gift Selection */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                {hasGiftSelected ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-amber-600" />
                )}
                <span className="text-sm text-[#1A1A1A]/80">Default gift selected</span>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs text-[#D2B887] hover:text-[#D2B887]/80"
                onClick={() => {
                  onOpenChange(false);
                  onEditGift();
                }}
              >
                {hasGiftSelected ? 'Change' : 'Select'}
              </Button>
            </div>

            {/* Shipping Address */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                {hasCompleteAddress ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-amber-600" />
                )}
                <span className="text-sm text-[#1A1A1A]/80">Shipping address</span>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs text-[#D2B887] hover:text-[#D2B887]/80"
                onClick={() => {
                  onOpenChange(false);
                  onEditAddress();
                }}
              >
                {hasCompleteAddress ? 'Edit' : 'Add'}
              </Button>
            </div>
          </div>

          {/* Timeline - Only show if ready */}
          {isReady && (
            <div className="bg-[#EFE7DD] rounded-xl p-4">
              <h3 className="text-sm font-medium text-[#1A1A1A] mb-3">Automation Timeline</h3>
              <div className="space-y-3">
                <div className="flex items-center gap-3">
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center ${isReserved ? 'bg-emerald-100' : 'bg-[#D2B887]/20'}`}>
                    <CreditCard className={`w-4 h-4 ${isReserved ? 'text-emerald-600' : 'text-[#D2B887]'}`} />
                  </div>
                  <div className="flex-1">
                    <p className={`text-sm font-medium ${isReserved ? 'text-emerald-700' : 'text-[#1A1A1A]'}`}>
                      {isReserved ? 'Funds reserved ✓' : 'Funds will be reserved'}
                    </p>
                    <p className="text-xs text-[#1A1A1A]/60">
                      {isReserved ? 'Completed' : timing ? format(parseISO(timing.placeOrderOn), 'MMM d, yyyy') : 'When the order is placed'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center ${isOrdered ? 'bg-emerald-100' : 'bg-[#D2B887]/20'}`}>
                    <Package className={`w-4 h-4 ${isOrdered ? 'text-emerald-600' : 'text-[#D2B887]'}`} />
                  </div>
                  <div className="flex-1">
                    <p className={`text-sm font-medium ${isOrdered ? 'text-emerald-700' : 'text-[#1A1A1A]'}`}>
                      {isOrdered ? 'Order placed ✓' : 'Order will be placed'}
                    </p>
                    <p className="text-xs text-[#1A1A1A]/60">
                      {isOrdered ? 'Completed' : timing ? format(parseISO(timing.placeOrderOn), 'MMM d, yyyy') : 'On the place-by date'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center ${isDelivered ? 'bg-emerald-100' : 'bg-[#D2B887]/20'}`}>
                    <Gift className={`w-4 h-4 ${isDelivered ? 'text-emerald-600' : 'text-[#D2B887]'}`} />
                  </div>
                  <div className="flex-1">
                    <p className={`text-sm font-medium ${isDelivered ? 'text-emerald-700' : 'text-[#1A1A1A]'}`}>
                      {isDelivered ? 'Delivered ✓' : 'Arrives by'}
                    </p>
                    <p className="text-xs text-[#1A1A1A]/60">
                      {isDelivered ? 'Completed' : format(nextOccurrence, 'MMM d, yyyy')}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Cost & Action */}
          <div className="flex items-center justify-between pt-2 gap-3">
            <div className="text-sm text-[#1A1A1A]/70">
              {!WALLET_CHECKOUT_ENABLED ? (
                <span>Saved as a reminder. Buy it from the store when you want.</span>
              ) : holdLine ? (
                <span>{holdLine}. Nothing new will be charged.</span>
              ) : assessment.shortfall > 0 ? (
                <span>${assessment.shortfall.toFixed(2)} more is needed before this can be ordered.</span>
              ) : (
                <span>Order uses the wallet hold when one is set aside.</span>
              )}
            </div>
            {WALLET_CHECKOUT_ENABLED && isReady && (
              <Button
                onClick={handleOrderNow}
                disabled={isOrdering || !canOrderNow}
                className="bg-[#D2B887] hover:bg-[#D2B887]/90 text-[#1A1A1A]"
              >
                {isOrdering ? (
                  'Processing...'
                ) : (
                  <>
                    <Truck className="w-4 h-4 mr-2" />
                    Order Now
                  </>
                )}
              </Button>
            )}
            {!WALLET_CHECKOUT_ENABLED && (
              <a href={externalStoreUrl('gift')} target="_blank" rel="noopener noreferrer" onClick={(event) => { event.preventDefault(); void openExternalStore('gift', null, 'automation'); }} className="inline-flex items-center rounded-md bg-[#2A2520] px-3 py-2 text-sm font-semibold text-white">
                Shop this gift
              </a>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
