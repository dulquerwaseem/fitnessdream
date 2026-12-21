import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ConfirmActionDialog } from "@/components/confirm-action-dialog";
import { PtEnrollDialog, type EditablePtEnrollment } from "@/components/pt-enroll-dialog";
import { useSession } from "@/hooks/use-session";
import { softDelete } from "@/lib/soft-delete";
import { toast } from "sonner";
import { MoreHorizontal, Pencil, Trash2 } from "lucide-react";

/**
 * "..." row menu for a PT enrollment: Edit (any role, reuses the Enroll PT
 * dialog pre-filled) and Delete (admin only at the UI layer — current RLS
 * doesn't enforce this at the DB level, see the migration note alongside
 * this feature's commit). Delete soft-deletes only the pt_enrollments row;
 * if it has a linked invoice, the confirmation explicitly says the invoice
 * and its payments stay in Billing untouched.
 */
export function PtEnrollmentRowMenu({
  enrollment,
  memberId,
  memberName,
  memberPhone,
  invoiceNumber,
}: {
  enrollment: EditablePtEnrollment & { invoice_id?: string | null };
  memberId: string;
  memberName: string;
  memberPhone: string | null;
  invoiceNumber?: string | null;
}) {
  const qc = useQueryClient();
  const { isAdmin } = useSession();
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["pt-enrollments"] });
    qc.invalidateQueries({ queryKey: ["member-pt"] });
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0">
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => setEditOpen(true)}>
            <Pencil className="h-3.5 w-3.5 mr-2" /> Edit
          </DropdownMenuItem>
          {isAdmin && (
            <DropdownMenuItem onClick={() => setDeleteOpen(true)} className="text-destructive focus:text-destructive">
              <Trash2 className="h-3.5 w-3.5 mr-2" /> Delete
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <PtEnrollDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        fixedMember={{ id: memberId, full_name: memberName, phone: memberPhone }}
        enrollment={enrollment}
      />

      <ConfirmActionDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={`Delete this PT enrollment for ${memberName}?`}
        description={
          enrollment.invoice_id
            ? `This will move the enrollment to Recently Deleted (restorable for 30 days). Its invoice${invoiceNumber ? ` (#${invoiceNumber})` : ""} and any payments on it are NOT deleted — they stay as-is in Billing.`
            : `This will move the enrollment to Recently Deleted. You can restore it from Settings within 30 days.`
        }
        confirmLabel="Delete enrollment"
        askReason
        onConfirm={async (reason) => {
          try {
            await softDelete({
              table: "pt_enrollments",
              id: enrollment.id,
              memberId,
              reason,
              summary: `Deleted PT enrollment (${enrollment.program_name ?? "program"}) for ${memberName}`,
            });
            toast.success("PT enrollment moved to Recently Deleted");
            invalidate();
          } catch (e) {
            toast.error(e instanceof Error ? e.message : "Delete failed");
          }
        }}
      />
    </>
  );
}
