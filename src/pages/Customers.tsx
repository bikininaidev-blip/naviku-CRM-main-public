import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Building, Search, Plus, Phone, Mail, Edit } from "lucide-react";
import AddCustomerModal from "@/components/modals/AddCustomerModal";
import { toast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { useProfile, getVisibleUserIds } from "@/hooks/useProfile";

const Customers: React.FC = () => {
  const { user } = useAuth();
  const { profile } = useProfile();

  const [searchQuery, setSearchQuery] = useState("");
  const [showAddModal, setShowAddModal] = useState(false);

  // NEW: edit modal state
  const [showEditModal, setShowEditModal] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<any | null>(null);

  const [visibleUserIds, setVisibleUserIds] = useState<string[]>([]);

  useEffect(() => {
    if (!user || !profile) return;

    const loadVisibleIds = async () => {
      try {
        const ids = await getVisibleUserIds(profile);
        setVisibleUserIds(ids);
      } catch (err) {
        console.error("Failed to load visible user IDs", err);
      }
    };

    loadVisibleIds();
  }, [user, profile]);

  const { data: customers, isLoading, refetch } = useQuery({
    queryKey: ["customers", visibleUserIds],
    enabled: user != null && visibleUserIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("organizations")
        .select("*")
        .eq("type", "customer")
        .in("created_by", visibleUserIds)
        .order("created_at", { ascending: false });

      if (error) throw error;
      return data;
    },
  });

  const filteredCustomers = customers?.filter((customer) => {
    const q = searchQuery.toLowerCase();
    return (
      customer.name?.toLowerCase().includes(q) ||
      customer.industry?.toLowerCase().includes(q)
    );
  });

  const openEdit = (customer: any) => {
    setSelectedCustomer(customer);
    setShowEditModal(true);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold">Customers</h1>
          <p className="text-muted-foreground">Manage your customer accounts</p>
        </div>
        <Button onClick={() => setShowAddModal(true)}>
          <Plus className="h-4 w-4 mr-2" />
          Add Customer
        </Button>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-4">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search customers..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-10"
              />
            </div>
          </div>
        </CardHeader>

        <CardContent>
          {isLoading ? (
            <div className="text-center py-8 text-muted-foreground">
              Loading...
            </div>
          ) : filteredCustomers && filteredCustomers.length > 0 ? (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {filteredCustomers.map((customer) => (
                <Card
                  key={customer.id}
                  className="hover:shadow-md transition-shadow"
                >
                  <CardContent className="pt-6">
                    <div className="flex items-start gap-3">
                      <div className="p-2 bg-primary/10 rounded-lg">
                        <Building className="h-5 w-5 text-primary" />
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <h3 className="font-semibold truncate">
                              {customer.name}
                            </h3>
                            {customer.industry && (
                              <Badge variant="secondary" className="mt-1">
                                {customer.industry}
                              </Badge>
                            )}
                          </div>

                          {/* NEW: Edit button */}
                          <Button
                            variant="outline"
                            size="icon"
                            onClick={() => openEdit(customer)}
                            title="Edit customer"
                          >
                            <Edit className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 space-y-2 text-sm">
                      {customer.phone && (
                        <div className="flex items-center gap-2 text-muted-foreground">
                          <Phone className="h-4 w-4 flex-shrink-0" />
                          <span>{customer.phone}</span>
                        </div>
                      )}
                      {customer.email && (
                        <div className="flex items-center gap-2 text-muted-foreground">
                          <Mail className="h-4 w-4 flex-shrink-0" />
                          <span className="truncate">{customer.email}</span>
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : (
            <div className="text-center py-12">
              <Building className="h-12 w-12 mx-auto text-muted-foreground mb-4" />
              <p className="text-muted-foreground">
                {searchQuery ? "No customers found" : "No customers yet"}
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* CREATE */}
      <AddCustomerModal
        isOpen={showAddModal}
        onOpenChange={setShowAddModal}
        mode="customer"
        onSuccess={() => {
          refetch();
          toast({
            title: "Success",
            description: "Customer created successfully",
          });
        }}
      />

      {/* EDIT */}
      <AddCustomerModal
        isOpen={showEditModal}
        onOpenChange={(open) => {
          setShowEditModal(open);
          if (!open) setSelectedCustomer(null);
        }}
        mode="customer"
        editCustomer={selectedCustomer}
        onSuccess={() => {
          refetch();
          toast({
            title: "Success",
            description: "Customer updated successfully",
          });
        }}
      />
    </div>
  );
};

export default Customers;
