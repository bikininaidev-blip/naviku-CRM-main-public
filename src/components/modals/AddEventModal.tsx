import React, { useEffect, useMemo, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { CalendarIcon, Clock } from 'lucide-react';
import { format } from 'date-fns';
import { cn } from '@/lib/utils';
import { useAuth } from '@/hooks/useAuth';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';

type EditableEvent = {
  id: string;
  subject?: string | null;
  scheduled_at?: string | null;
  starts_at?: string | null; // fallback if you pass CalendarEvent
  description?: string | null;
  location?: string | null;
  activity_type?: string | null;
  status?: string | null;
};

interface AddEventModalProps {
  isOpen: boolean;
  onClose: () => void;

  /**
   * Keep this name to avoid changing other files.
   * It will be called after add OR edit succeeds.
   */
  onEventAdded: () => void;

  selectedDate?: Date;

  /**
   * NEW:
   * If provided -> modal becomes "Edit" mode, and will be prefilled.
   */
  eventToEdit?: EditableEvent | null;
}

export const AddEventModal: React.FC<AddEventModalProps> = ({
  isOpen,
  onClose,
  onEventAdded,
  selectedDate,
  eventToEdit,
}) => {
  const { user } = useAuth();
  const { toast } = useToast();

  const isEditMode = !!eventToEdit?.id;
  const [isLoading, setIsLoading] = useState(false);

  const initialDateTime = useMemo(() => {
    const iso = eventToEdit?.scheduled_at || eventToEdit?.starts_at || null;
    if (!iso) return null;
    const d = new Date(iso);
    return isNaN(d.getTime()) ? null : d;
  }, [eventToEdit]);

  const [date, setDate] = useState<Date>(selectedDate || new Date());
  const [formData, setFormData] = useState({
    title: '',
    time: '',
    location: '',
    description: '',
  });

  // Prefill when opening in edit mode (or when selectedDate changes for add)
  useEffect(() => {
    if (!isOpen) return;

    if (isEditMode && eventToEdit) {
      const dt = initialDateTime || new Date();
      const hh = String(dt.getHours()).padStart(2, '0');
      const mm = String(dt.getMinutes()).padStart(2, '0');

      setDate(dt);

      setFormData({
        title: (eventToEdit.subject || '').trim(),
        time: `${hh}:${mm}`,
        location: (eventToEdit.location || '').trim(),
        description: (eventToEdit.description || '').trim(),
      });

      return;
    }

    // Add mode
    setDate(selectedDate || new Date());
    setFormData({
      title: '',
      time: '',
      location: '',
      description: '',
    });
  }, [isOpen, isEditMode, eventToEdit, selectedDate, initialDateTime]);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleClose = () => {
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!user) {
      toast({
        title: "Error",
        description: "You must be logged in to manage events.",
        variant: "destructive",
      });
      return;
    }

    if (!formData.title.trim()) {
      toast({
        title: "Error",
        description: "Event title is required.",
        variant: "destructive",
      });
      return;
    }

    if (!formData.time.trim()) {
      toast({
        title: "Error",
        description: "Event time is required.",
        variant: "destructive",
      });
      return;
    }

    setIsLoading(true);

    try {
      // Combine date + time -> ISO
      const eventDateTime = new Date(date);
      const [hours, minutes] = formData.time.split(':');
      eventDateTime.setHours(parseInt(hours), parseInt(minutes), 0, 0);

      const scheduledISO = eventDateTime.toISOString();

      if (isEditMode && eventToEdit?.id) {
        // ✅ UPDATE (edit)
        const payload: any = {
          subject: formData.title.trim(),
          scheduled_at: scheduledISO,
          description: formData.description.trim() || null,
          // NOTE: your DB mapping doesn’t currently store location anywhere,
          // so we keep the field in UI but don’t write it unless you add a column.
        };

        const { error } = await (supabase as any)
          .from('sales_activities')
          .update(payload)
          .eq('id', eventToEdit.id)
          .eq('created_by', user.id);

        if (error) throw error;

        toast({
          title: "Success",
          description: "Event updated successfully!",
        });
      } else {
        // ✅ INSERT (add)
        const { error } = await (supabase as any)
          .from('sales_activities')
          .insert([
            {
              subject: formData.title.trim(),
              scheduled_at: scheduledISO,
              description: formData.description.trim() || null,
              activity_type: 'meeting_online', // matches your CalendarEvent union
              status: 'scheduled',
              created_by: user.id,
            },
          ]);

        if (error) throw error;

        toast({
          title: "Success",
          description: "Event added successfully!",
        });
      }

      onEventAdded();
      onClose();
    } catch (error) {
      console.error('Error saving event:', error);
      toast({
        title: "Error",
        description: isEditMode ? "Failed to update event. Please try again." : "Failed to add event. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-[525px]">
        <DialogHeader>
          <DialogTitle>{isEditMode ? "Edit Event" : "Add New Event"}</DialogTitle>
          <DialogDescription>
            {isEditMode
              ? "Update your event details below."
              : "Schedule a new event in your calendar. Fill in the event details below."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="title">Event Title *</Label>
            <Input
              id="title"
              name="title"
              value={formData.title}
              onChange={handleInputChange}
              placeholder="Enter event title"
              required
              disabled={isLoading}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="date">Date *</Label>
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    className={cn(
                      "w-full justify-start text-left font-normal",
                      !date && "text-muted-foreground"
                    )}
                    disabled={isLoading}
                    type="button"
                  >
                    <CalendarIcon className="mr-2 h-4 w-4" />
                    {date ? format(date, "PPP") : <span>Pick a date</span>}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="single"
                    selected={date}
                    onSelect={(newDate) => newDate && setDate(newDate)}
                    initialFocus
                    className="pointer-events-auto"
                  />
                </PopoverContent>
              </Popover>
            </div>

            <div className="space-y-2">
              <Label htmlFor="time">Time *</Label>
              <div className="relative">
                <Clock className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4" />
                <Input
                  id="time"
                  name="time"
                  type="time"
                  value={formData.time}
                  onChange={handleInputChange}
                  className="pl-10"
                  required
                  disabled={isLoading}
                />
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="location">Location</Label>
            <Input
              id="location"
              name="location"
              value={formData.location}
              onChange={handleInputChange}
              placeholder="Enter event location"
              disabled={isLoading}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="description">Description</Label>
            <Textarea
              id="description"
              name="description"
              value={formData.description}
              onChange={handleInputChange}
              placeholder="Add event details..."
              rows={3}
              disabled={isLoading}
            />
          </div>

          <div className="flex justify-end space-x-2 pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={handleClose}
              disabled={isLoading}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isLoading}>
              {isEditMode ? (isLoading ? "Updating..." : "Update Event") : (isLoading ? "Adding..." : "Add Event")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};
