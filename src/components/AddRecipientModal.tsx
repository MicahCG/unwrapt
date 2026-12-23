
import React, { useContext, useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Plus, X } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/components/auth/AuthProvider';
import { useToast } from '@/hooks/use-toast';
import { ToastAction } from '@/components/ui/toast';
import { TheaContextValue } from '@/hooks/useThea';
import { sanitizeInput, sanitizeAddress } from '@/utils/inputSanitization';
import { ErrorHandler } from '@/utils/errorHandler';
import { rateLimiter, RATE_LIMITS } from '@/utils/rateLimiter';
import { useQueryClient } from '@tanstack/react-query';
import { checkAddress, isAddressComplete, type AddressCheck } from '@/lib/addressVerification';
import OccasionFields from '@/components/recipients/OccasionFields';
import { trackRecipientAdded } from '@/lib/productAnalytics';

interface AddRecipientFormProps {
  onCancel: () => void;
  onSuccess: () => void;
  /** Pre-fills the name field (e.g. tapping a "+ Add Jordan" suggestion from Thea's chat). */
  initialName?: string;
}

/** The add-recipient form itself, with no Dialog/modal chrome - reusable as a centered
 * modal (AddRecipientModal, below, for mobile) or rendered inline (desktop's side panel,
 * see ManualHomeTab). */
export const AddRecipientForm: React.FC<AddRecipientFormProps> = ({ onCancel, onSuccess, initialName }) => {
  const [isLoading, setIsLoading] = useState(false);
  const [showAddress, setShowAddress] = useState(false);
  // Result of checking the delivery address before saving; non-null means we're asking the user to decide.
  const [addressCheck, setAddressCheck] = useState<Extract<AddressCheck, { status: 'suggest' | 'notfound' }> | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const { user } = useAuth();
  const { toast } = useToast();
  const thea = useContext(TheaContextValue); // null outside the provider (e.g. onboarding): just no nudge button
  const queryClient = useQueryClient();

  const [formData, setFormData] = useState({
    name: initialName || '',
    relationship: '',
    birthday: '',
    anniversary: '',
    street: '',
    city: '',
    state: '',
    zip_code: '',
    country: 'United States',
    interests: [] as string[]
  });

  // Keeps the name field in sync if this same mounted instance is asked to prefill a
  // different name (e.g. the inline desktop panel reused across two different chips)
  // without a remount - mirrors EditRecipientModal's reset-on-prop-change pattern.
  useEffect(() => {
    setFormData((prev) => ({ ...prev, name: initialName || prev.name }));
  }, [initialName]);

  const [newInterest, setNewInterest] = useState('');

  const handleInputChange = (field: string, value: string) => {
    if (['street', 'city', 'state', 'zip_code', 'country'].includes(field)) setAddressCheck(null);
    let sanitizedValue = value;

    // Apply appropriate sanitization based on field type
    switch (field) {
      case 'street':
      case 'city':
      case 'state':
      case 'country':
        sanitizedValue = sanitizeAddress(value);
        break;
      default:
        sanitizedValue = sanitizeInput(value);
        break;
    }

    setFormData(prev => ({
      ...prev,
      [field]: sanitizedValue
    }));
  };

  const addInterest = () => {
    if (newInterest.trim() && formData.interests.length < 3) {
      const sanitizedInterest = sanitizeInput(newInterest.trim());
      if (sanitizedInterest && !formData.interests.includes(sanitizedInterest)) {
        setFormData(prev => ({
          ...prev,
          interests: [...prev.interests, sanitizedInterest]
        }));
        setNewInterest('');
      }
    }
  };

  const removeInterest = (interest: string) => {
    setFormData(prev => ({
      ...prev,
      interests: prev.interests.filter(i => i !== interest)
    }));
  };

  const validateForm = (): string | null => {
    if (!formData.name.trim()) {
      return ErrorHandler.handleValidationError('name', formData.name);
    }

    return null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!user) {
      toast({
        title: "Error",
        description: "You must be logged in to add recipients",
        variant: "destructive",
      });
      return;
    }

    // Rate limiting check
    const rateLimitKey = `add-recipient-${user.id}`;
    if (!rateLimiter.isAllowed(rateLimitKey, RATE_LIMITS.FORM_SUBMISSIONS)) {
      toast({
        title: "Too Many Requests",
        description: "Please wait a moment before adding another recipient",
        variant: "destructive",
      });
      return;
    }

    // Validate form
    const validationError = validateForm();
    if (validationError) {
      toast({
        title: "Validation Error",
        description: validationError,
        variant: "destructive",
      });
      return;
    }

    // Confirm the delivery address is real before saving it, so a typo doesn't surface weeks later
    // when a gift is about to ship. Only blocks on clearly invalid input; everything else is the user's call.
    if (isAddressComplete(formData)) {
      setIsVerifying(true);
      const check = await checkAddress(formData);
      setIsVerifying(false);
      if (check.status === 'invalid') {
        setShowAddress(true);
        toast({ title: 'Check the address', description: check.errors.join(' '), variant: 'destructive' });
        return;
      }
      if (check.status === 'suggest' || check.status === 'notfound') {
        setShowAddress(true);
        setAddressCheck(check);
        return;
      }
    }

    await saveRecipient(formData);
  };

  const saveRecipient = async (data: typeof formData) => {
    if (!user) return;
    setAddressCheck(null);
    setIsLoading(true);

    try {
      const { error } = await supabase
        .from('recipients')
        .insert([
          {
            user_id: user.id,
            name: data.name,
            email: null,
            phone: null,
            relationship: data.relationship || null,
            birthday: data.birthday || null,
            anniversary: data.anniversary || null,
            street: data.street || null,
            city: data.city || null,
            state: data.state || null,
            zip_code: data.zip_code || null,
            country: data.country,
            notes: null,
            interests: data.interests.length > 0 ? data.interests : null,
          }
        ]);

      if (error) {
        throw error;
      }

      void trackRecipientAdded('manual');

      // A gentle, specific nudge: say what Thea still needs, and offer to finish it together right now.
      const hasAddress = Boolean(formData.street && formData.city && formData.state && formData.zip_code);
      const missing = [
        formData.interests.length === 0 && 'what they love',
        !hasAddress && 'a shipping address',
        !formData.birthday && !formData.anniversary && 'a date',
      ].filter(Boolean) as string[];
      const first = formData.name.trim().split(/\s+/)[0] || 'They';
      if (missing.length && thea) {
        toast({
          title: `${first} is added`,
          description: `Add ${missing.join(', ').replace(/, ([^,]*)$/, ' and $1')} and Thea can start planning ahead.`,
          action: (
            <ToastAction
              altText={`Finish setting up ${first} with Thea`}
              onClick={() => thea.openThea({
                surface: 'recipient',
                recipientName: formData.name.trim(),
                autoStart: true,
                starter: `I just added ${formData.name.trim()}. Help me finish setting them up so you can plan their gifts.`,
              })}
            >
              Finish with Thea
            </ToastAction>
          ),
        });
      } else {
        toast({
          title: "Success!",
          description: "Recipient added successfully",
        });
      }

      queryClient.invalidateQueries({ queryKey: ['recipients'] });
      onSuccess();
    } catch (error: unknown) {
      console.error('Error adding recipient:', error);
      const friendlyMessage = ErrorHandler.handleApiError(error, 'add-recipient', user.id);
      toast({
        title: "Error",
        description: friendlyMessage,
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="name">Name *</Label>
          <Input
            id="name"
            value={formData.name}
            onChange={(e) => handleInputChange('name', e.target.value)}
            placeholder="Enter full name"
            required
            maxLength={100}
          />
        </div>
        <div>
          <Label htmlFor="relationship">Relationship</Label>
          <Input
            id="relationship"
            value={formData.relationship}
            onChange={(e) => handleInputChange('relationship', e.target.value)}
            placeholder="e.g., Friend, Family, Colleague"
            maxLength={50}
          />
        </div>
      </div>

      <OccasionFields
        idPrefix="add-occasion"
        value={{ birthday: formData.birthday, anniversary: formData.anniversary }}
        onChange={(occasions) => setFormData((prev) => ({ ...prev, ...occasions }))}
      />

      <div className="space-y-4 rounded-2xl border border-[#E4DCD2] bg-[#FAF8F3] p-4">
        <button type="button" onClick={() => setShowAddress((value) => !value)} className="flex w-full items-center justify-between text-left">
          <span><span className="block font-medium">Delivery address</span><span className="text-xs text-muted-foreground">Optional now; required before an order is placed</span></span>
          <span className="text-sm font-medium text-[#9A7848]">{showAddress ? 'Hide' : 'Add'}</span>
        </button>
        {showAddress && <>
        <div>
          <Label htmlFor="street">Street Address</Label>
          <Input
            id="street"
            value={formData.street}
            onChange={(e) => handleInputChange('street', e.target.value)}
            placeholder="Enter street address"
            maxLength={200}
          />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <Label htmlFor="city">City</Label>
            <Input
              id="city"
              value={formData.city}
              onChange={(e) => handleInputChange('city', e.target.value)}
              placeholder="Enter city"
              maxLength={100}
            />
          </div>
          <div>
            <Label htmlFor="state">State</Label>
            <Input
              id="state"
              value={formData.state}
              onChange={(e) => handleInputChange('state', e.target.value)}
              placeholder="Enter state"
              maxLength={50}
            />
          </div>
          <div>
            <Label htmlFor="zip_code">ZIP Code</Label>
            <Input
              id="zip_code"
              value={formData.zip_code}
              onChange={(e) => handleInputChange('zip_code', e.target.value)}
              placeholder="Enter ZIP code"
              maxLength={20}
            />
          </div>
        </div>
        <div>
          <Label htmlFor="country">Country</Label>
          <Input
            id="country"
            value={formData.country}
            onChange={(e) => handleInputChange('country', e.target.value)}
            placeholder="Enter country"
            maxLength={100}
          />
        </div>
        </>}
      </div>

      <div>
        <div className="flex items-center justify-between"><Label htmlFor="interests">Interests</Label><span className="text-xs text-muted-foreground">{formData.interests.length}/3</span></div>
        <div className="flex gap-2 mb-2">
          <Input
            value={newInterest}
            onChange={(e) => setNewInterest(e.target.value)}
            placeholder="Add an interest"
            onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addInterest())}
            maxLength={50}
            disabled={formData.interests.length >= 3}
          />
          <Button type="button" onClick={addInterest} size="sm" disabled={formData.interests.length >= 3 || !newInterest.trim()}>
            <Plus className="h-4 w-4" />
          </Button>
        </div>
        <div className="flex flex-wrap gap-2">
          {formData.interests.map((interest, index) => (
            <Badge key={index} variant="secondary" className="flex items-center gap-1">
              {interest}
              <X
                className="h-3 w-3 cursor-pointer"
                onClick={() => removeInterest(interest)}
              />
            </Badge>
          ))}
        </div>
      </div>


      {addressCheck && (
        <div role="alert" className="space-y-3 rounded-2xl border border-[#E0C9A6] bg-[#FBF3E4] p-4 text-sm text-[#3B332B]">
          {addressCheck.status === 'suggest' ? (
            <>
              <p className="font-medium">Did you mean this address?</p>
              <p>
                {addressCheck.suggestion.street}<br />
                {addressCheck.suggestion.city}, {addressCheck.suggestion.state} {addressCheck.suggestion.zip_code}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" className="bg-[#2A2520] text-[#F4ECDD] hover:bg-[#2A2520]/90"
                  onClick={() => {
                    const next = { ...formData, ...addressCheck.suggestion };
                    setFormData(next);
                    void saveRecipient(next);
                  }}>
                  Use this address
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => void saveRecipient(formData)}>Keep mine</Button>
              </div>
            </>
          ) : (
            <>
              <p className="font-medium">We couldn't find that address.</p>
              <p>Check the street, city and ZIP for typos. If it's new or rural it may just be missing from our records.</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" className="bg-[#2A2520] text-[#F4ECDD] hover:bg-[#2A2520]/90" onClick={() => { setAddressCheck(null); setShowAddress(true); }}>Edit address</Button>
                <Button type="button" size="sm" variant="outline" onClick={() => void saveRecipient(formData)}>Save anyway</Button>
              </div>
            </>
          )}
        </div>
      )}

      <div className="grid grid-cols-[auto_1fr] gap-2 pt-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={isLoading || isVerifying || !formData.name.trim()} className="h-11 bg-[#2A2520] text-[#F4ECDD] hover:bg-[#2A2520]/90">
          {isVerifying ? 'Checking address...' : isLoading ? 'Adding...' : 'Add Recipient'}
        </Button>
      </div>
    </form>
  );
};

interface AddRecipientModalProps {
  onRecipientAdded?: () => void;
  children?: React.ReactNode;
  isOpen?: boolean;
  onClose?: () => void;
  /** Pre-fills the name field (e.g. tapping a "+ Add Jordan" suggestion from Thea's chat). */
  initialName?: string;
}

export const AddRecipientModal: React.FC<AddRecipientModalProps> = ({
  onRecipientAdded,
  children,
  isOpen,
  onClose,
  initialName,
}) => {
  const [internalIsOpen, setInternalIsOpen] = useState(false);

  // Use external state if provided, otherwise use internal state
  const modalIsOpen = isOpen !== undefined ? isOpen : internalIsOpen;
  const handleOpenChange = (open: boolean) => {
    if (onClose && isOpen !== undefined) {
      if (!open) onClose();
    } else {
      setInternalIsOpen(open);
    }
  };

  const handleSuccess = () => {
    handleOpenChange(false);
    onRecipientAdded?.();
  };

  return (
    <Dialog open={modalIsOpen} onOpenChange={handleOpenChange}>
      {children && (
        <DialogTrigger asChild>
          {children}
        </DialogTrigger>
      )}
      <DialogContent className="max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-lg overflow-y-auto rounded-[24px] p-5 sm:p-6">
        <DialogHeader>
          <DialogTitle>Add New Recipient</DialogTitle>
        </DialogHeader>
        <AddRecipientForm onCancel={() => handleOpenChange(false)} onSuccess={handleSuccess} initialName={initialName} />
      </DialogContent>
    </Dialog>
  );
};

export default AddRecipientModal;
