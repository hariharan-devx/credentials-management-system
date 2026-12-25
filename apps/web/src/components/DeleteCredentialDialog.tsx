import {
  Alert,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
} from '@mui/material';
import type { CredentialMetadata } from '@vault/shared';
import { useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import { credentialsApi } from '../api/credentials';

interface DeleteCredentialDialogProps {
  credential: CredentialMetadata | null;
  open: boolean;
  onClose: () => void;
  onDeleted: (deletedId: string) => void;
}

export function DeleteCredentialDialog({
  credential,
  open,
  onClose,
  onDeleted,
}: DeleteCredentialDialogProps) {
  const [isDeleting, setIsDeleting] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setApiError(null);
      setIsDeleting(false);
    }
  }, [open]);

  const handleConfirm = async () => {
    if (!credential) return;
    setIsDeleting(true);
    setApiError(null);
    try {
      await credentialsApi.remove(credential.id);
      onDeleted(credential.id);
    } catch (err) {
      if (err instanceof ApiError) {
        setApiError(err.message);
      } else {
        setApiError('Failed to delete credential. Please try again.');
      }
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={isDeleting ? undefined : onClose}
      aria-labelledby="delete-credential-dialog-title"
      aria-describedby="delete-credential-dialog-description"
      maxWidth="xs"
      fullWidth
    >
      <DialogTitle id="delete-credential-dialog-title">
        Delete credential?
      </DialogTitle>
      <DialogContent>
        {apiError && (
          <Alert severity="error" sx={{ mb: 2 }} role="alert">
            {apiError}
          </Alert>
        )}
        <DialogContentText id="delete-credential-dialog-description">
          Are you sure you want to permanently delete{' '}
          <strong>{credential?.name ?? 'this credential'}</strong>? This action cannot be
          undone.
        </DialogContentText>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={isDeleting}>
          Cancel
        </Button>
        <Button
          onClick={() => void handleConfirm()}
          color="error"
          variant="contained"
          disabled={isDeleting}
          startIcon={
            isDeleting ? <CircularProgress size={16} color="inherit" /> : undefined
          }
        >
          {isDeleting ? 'Deleting...' : 'Delete'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
