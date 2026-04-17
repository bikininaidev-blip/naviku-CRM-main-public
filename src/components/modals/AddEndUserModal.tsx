import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

interface AddEndUserModalProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: () => void;
  editEndUser?: any | null;
}

interface NewEndUser {
  name: string;
  taxId: string;
  website: string;
  phone: string;
  email: string;
  marketSize: string;
  industry: string;
  addresses: {
    street: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
  }[];
}

const EMPTY_END_USER: NewEndUser = {
  name: "",
  taxId: "",
  website: "",
  phone: "",
  email: "",
  marketSize: "",
  industry: "",
  addresses: [
    {
      street: "",
      city: "",
      state: "",
      postalCode: "",
      country: "Indonesia",
    },
  ],
};

export default function AddEndUserModal({
  isOpen,
  onOpenChange,
  onSuccess,
  editEndUser = null,
}: AddEndUserModalProps) {
  const isEditMode = !!editEndUser?.id;

  const [loading, setLoading] = useState(false);
  const [newEndUser, setNewEndUser] = useState<NewEndUser>(EMPTY_END_USER);

  useEffect(() => {
    if (!isOpen) return;

    if (isEditMode) {
      const addr0 = Array.isArray(editEndUser?.addresses) ? editEndUser.addresses?.[0] : null;

      setNewEndUser({
        name: editEndUser?.name ?? "",
        taxId: editEndUser?.tax_id ?? "",
        website: editEndUser?.website ?? "",
        phone: editEndUser?.phone ?? "",
        email: editEndUser?.email ?? "",
        marketSize: editEndUser?.market_size ?? "",
        industry: editEndUser?.industry ?? "",
        addresses: [
          {
            street: addr0?.street ?? "",
            city: addr0?.city ?? "",
            state: addr0?.state ?? "",
            postalCode: addr0?.postalCode ?? addr0?.postal_code ?? addr0?.zip ?? "",
            country: addr0?.country ?? "Indonesia",
          },
        ],
      });
      return;
    }

    setNewEndUser(EMPTY_END_USER);
  }, [isOpen, isEditMode, editEndUser]);

  const handleSubmit = async () => {
    if (!newEndUser.name.trim()) {
      toast.error("End user name is required");
      return;
    }

    setLoading(true);
    try {
      const { data } = await supabase.auth.getUser();
      if (!data.user) {
        toast.error("You must be logged in");
        return;
      }

      const hasAnyAddress =
        newEndUser.addresses?.filter(
          (addr) =>
            addr.street.trim() ||
            addr.city.trim() ||
            addr.state.trim() ||
            addr.postalCode.trim()
        ).length > 0;

      const payload: any = {
        name: newEndUser.name.trim(),
        tax_id: newEndUser.taxId.trim() || null,
        website: newEndUser.website.trim() || null,
        phone: newEndUser.phone.trim() || null,
        email: newEndUser.email.trim() || null,
        market_size: newEndUser.marketSize.trim() || null,
        industry: newEndUser.industry.trim() || null,
        addresses: hasAnyAddress
          ? [
              {
                street: newEndUser.addresses[0].street,
                city: newEndUser.addresses[0].city,
                state: newEndUser.addresses[0].state,
                postalCode: newEndUser.addresses[0].postalCode,
                country: newEndUser.addresses[0].country,
              },
            ]
          : null,
      };

      if (isEditMode) {
        const { error } = await supabase
          .from("organizations")
          .update(payload)
          .eq("id", editEndUser.id);

        if (error) throw error;

        toast.success("End user updated successfully!");
        onSuccess?.();
        onOpenChange(false);
        return;
      }

      const { error } = await supabase.from("organizations").insert({
        ...payload,
        type: "end_user",
        created_by: data.user.id,
        approval_status: "draft",
        is_active: true,
      });

      if (error) throw error;

      toast.success("End user created successfully! Awaiting approval.");
      onSuccess?.();
      handleCancel();
    } catch (error: any) {
      console.error("Error saving end user:", error);
      toast.error(error?.message || "Failed to save end user");
    } finally {
      setLoading(false);
    }
  };

  const handleCancel = () => {
    setNewEndUser(EMPTY_END_USER);
    onOpenChange(false);
  };

  const updateAddress = (
    index: number,
    field: keyof NewEndUser["addresses"][0],
    value: string
  ) => {
    const updatedAddresses = [...newEndUser.addresses];
    updatedAddresses[index] = { ...updatedAddresses[index], [field]: value };
    setNewEndUser((prev) => ({ ...prev, addresses: updatedAddresses }));
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md animate-in zoom-in-95 duration-200 max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-xl">
            {isEditMode ? "Edit End User" : "Add New End User"}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 pt-4">
          <div className="space-y-2">
            <Label htmlFor="name" className="text-sm font-medium">
              End User Name <span className="text-destructive">*</span>
            </Label>
            <Input
              id="name"
              value={newEndUser.name}
              onChange={(e) =>
                setNewEndUser((prev) => ({ ...prev, name: e.target.value }))
              }
              placeholder="Enter end user organization name"
              className="w-full"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="taxId" className="text-sm font-medium">
              Tax ID / NPWP (Optional)
            </Label>
            <Input
              id="taxId"
              value={newEndUser.taxId}
              onChange={(e) =>
                setNewEndUser((prev) => ({ ...prev, taxId: e.target.value }))
              }
              placeholder="Enter tax identification number"
              className="w-full"
            />
          </div>

          <div className="space-y-2">
            <Label className="text-sm font-medium">Market Size (Optional)</Label>
            <Select
              value={newEndUser.marketSize}
              onValueChange={(value) =>
                setNewEndUser((prev) => ({ ...prev, marketSize: value }))
              }
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Select market size" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="SMB">Small and Medium Business (SMB)</SelectItem>
                <SelectItem value="Enterprise">Enterprise</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label className="text-sm font-medium">Industry (Optional)</Label>
            <Select
              value={newEndUser.industry}
              onValueChange={(value) =>
                setNewEndUser((prev) => ({ ...prev, industry: value }))
              }
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Select industry" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="technology">Technology</SelectItem>
                <SelectItem value="finance">Finance</SelectItem>
                <SelectItem value="healthcare">Healthcare</SelectItem>
                <SelectItem value="manufacturing">Manufacturing</SelectItem>
                <SelectItem value="retail">Retail</SelectItem>
                <SelectItem value="education">Education</SelectItem>
                <SelectItem value="government">Government</SelectItem>
                <SelectItem value="other">Other</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-1 gap-4">
            <div className="space-y-2">
              <Label htmlFor="website" className="text-sm font-medium">
                Website (Optional)
              </Label>
              <Input
                id="website"
                type="url"
                value={newEndUser.website}
                onChange={(e) =>
                  setNewEndUser((prev) => ({ ...prev, website: e.target.value }))
                }
                placeholder="https://www.example.com"
                className="w-full"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="phone" className="text-sm font-medium">
                Phone (Optional)
              </Label>
              <Input
                id="phone"
                type="tel"
                value={newEndUser.phone}
                onChange={(e) =>
                  setNewEndUser((prev) => ({ ...prev, phone: e.target.value }))
                }
                placeholder="Enter phone number"
                className="w-full"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="email" className="text-sm font-medium">
                Email (Optional)
              </Label>
              <Input
                id="email"
                type="email"
                value={newEndUser.email}
                onChange={(e) =>
                  setNewEndUser((prev) => ({ ...prev, email: e.target.value }))
                }
                placeholder="Enter email address"
                className="w-full"
              />
            </div>
          </div>

          <div className="space-y-3">
            <Label className="text-sm font-medium">Address (Optional)</Label>

            <div className="space-y-3 p-3 border rounded-lg">
              <div className="space-y-2">
                <Label htmlFor="street" className="text-xs font-medium">
                  Street Address
                </Label>
                <Textarea
                  id="street"
                  value={newEndUser.addresses[0].street}
                  onChange={(e) => updateAddress(0, "street", e.target.value)}
                  placeholder="Enter street address"
                  className="w-full resize-none"
                  rows={2}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label htmlFor="city" className="text-xs font-medium">
                    City
                  </Label>
                  <Input
                    id="city"
                    value={newEndUser.addresses[0].city}
                    onChange={(e) => updateAddress(0, "city", e.target.value)}
                    placeholder="City"
                    className="w-full"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="state" className="text-xs font-medium">
                    State/Province
                  </Label>
                  <Input
                    id="state"
                    value={newEndUser.addresses[0].state}
                    onChange={(e) => updateAddress(0, "state", e.target.value)}
                    placeholder="State"
                    className="w-full"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label htmlFor="postalCode" className="text-xs font-medium">
                    Postal Code
                  </Label>
                  <Input
                    id="postalCode"
                    value={newEndUser.addresses[0].postalCode}
                    onChange={(e) => updateAddress(0, "postalCode", e.target.value)}
                    placeholder="Postal Code"
                    className="w-full"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="country" className="text-xs font-medium">
                    Country
                  </Label>
                  <Select
                    value={newEndUser.addresses[0].country}
                    onValueChange={(value) => updateAddress(0, "country", value)}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Indonesia">Indonesia</SelectItem>
                      <SelectItem value="Singapore">Singapore</SelectItem>
                      <SelectItem value="Malaysia">Malaysia</SelectItem>
                      <SelectItem value="Thailand">Thailand</SelectItem>
                      <SelectItem value="Philippines">Philippines</SelectItem>
                      <SelectItem value="Vietnam">Vietnam</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-3 pt-6 gap-3">
          <Button variant="outline" onClick={handleCancel} className="sm:w-auto" disabled={loading}>
            Cancel
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={!newEndUser.name.trim() || loading}
            className="sm:w-auto"
          >
            {loading ? (isEditMode ? "Saving..." : "Creating...") : isEditMode ? "Save Changes" : "Create End User"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
