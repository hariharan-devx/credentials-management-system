import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import SearchIcon from '@mui/icons-material/Search';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import {
  Alert,
  Box,
  Button,
  Chip,
  IconButton,
  InputAdornment,
  Pagination,
  Paper,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import type { CredentialMetadata, CredentialType } from '@vault/shared';
import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import { credentialsApi, type PaginationMeta } from '../api/credentials';
import { CredentialDetailDrawer } from '../components/CredentialDetailDrawer';
import { CredentialFormDialog } from '../components/CredentialFormDialog';
import { DeleteCredentialDialog } from '../components/DeleteCredentialDialog';
import {
  CREDENTIAL_TYPE_META,
  CREDENTIAL_TYPES,
  formatIsoTimestamp,
} from '../utils/credentialLabels';

type FilterType = 'ALL' | CredentialType;

const DEFAULT_PAGINATION: PaginationMeta = {
  page: 1,
  limit: 20,
  total: 0,
  totalPages: 1,
};

export function VaultDashboardPage() {
  const [items, setItems] = useState<CredentialMetadata[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>(DEFAULT_PAGINATION);
  const [isLoading, setIsLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<FilterType>('ALL');
  const [tagFilter, setTagFilter] = useState('');
  const [page, setPage] = useState(1);
  const [reloadTick, setReloadTick] = useState(0);

  const [formOpen, setFormOpen] = useState(false);
  const [editingCredential, setEditingCredential] = useState<CredentialMetadata | null>(
    null,
  );
  const [selectedCredential, setSelectedCredential] =
    useState<CredentialMetadata | null>(null);
  const [deletingCredential, setDeletingCredential] =
    useState<CredentialMetadata | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>('');

  const hasActiveFilters =
    Boolean(searchQuery.trim()) || typeFilter !== 'ALL' || Boolean(tagFilter.trim());

  const loadCredentials = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      setApiError(null);
      try {
        const res = await credentialsApi.list(
          {
            page,
            limit: 20,
            type: typeFilter === 'ALL' ? undefined : typeFilter,
            q: searchQuery.trim() || undefined,
            tag: tagFilter.trim() || undefined,
          },
          signal,
        );
        setItems(res.items);
        setPagination(res.pagination);
        if (res.items.length === 0 && page > 1) {
          setPage(Math.max(1, res.pagination.totalPages));
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        if (err instanceof ApiError) {
          setApiError(err.message);
        } else {
          setApiError('Unable to load credentials. Please try again.');
        }
      } finally {
        if (!signal?.aborted) {
          setIsLoading(false);
        }
      }
    },
    [page, typeFilter, searchQuery, tagFilter],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadCredentials(controller.signal);
    return () => controller.abort();
  }, [loadCredentials, reloadTick]);

  const handleClearFilters = () => {
    setSearchQuery('');
    setTypeFilter('ALL');
    setTagFilter('');
    setPage(1);
  };

  const handleOpenCreate = () => {
    setEditingCredential(null);
    setFormOpen(true);
  };

  const handleOpenEdit = (credential: CredentialMetadata) => {
    setSelectedCredential(null);
    setEditingCredential(credential);
    setFormOpen(true);
  };

  const handleSaved = (saved: CredentialMetadata, mode: 'create' | 'edit') => {
    setFormOpen(false);
    setEditingCredential(null);
    setStatusMessage(
      mode === 'create'
        ? `Created credential ${saved.name}.`
        : `Updated credential ${saved.name}.`,
    );
    setReloadTick((t) => t + 1);
  };

  const handleDeleted = (deletedId: string) => {
    const name = deletingCredential?.name ?? 'credential';
    setDeletingCredential(null);
    if (selectedCredential?.id === deletedId) {
      setSelectedCredential(null);
    }
    setStatusMessage(`Deleted credential ${name}.`);
    setReloadTick((t) => t + 1);
  };

  return (
    <Stack spacing={3}>
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        justifyContent="space-between"
        alignItems={{ sm: 'center' }}
        spacing={2}
      >
        <Box>
          <Typography variant="h4" component="h1">
            Credentials Vault
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Secrets remain encrypted and masked until you explicitly reveal or copy them.
          </Typography>
        </Box>

        <Button
          variant="contained"
          startIcon={<AddIcon />}
          onClick={handleOpenCreate}
          size="large"
        >
          New Credential
        </Button>
      </Stack>

      <Paper variant="outlined" sx={{ p: 2 }}>
        <Stack spacing={2}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
            <TextField
              label="Search credentials"
              placeholder="Search by name or description"
              size="small"
              fullWidth
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              InputProps={{
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon fontSize="small" aria-hidden="true" />
                  </InputAdornment>
                ),
              }}
            />
            <TextField
              label="Filter by tag"
              placeholder="e.g. prod"
              size="small"
              sx={{ minWidth: { md: 220 } }}
              value={tagFilter}
              onChange={(e) => {
                setTagFilter(e.target.value);
                setPage(1);
              }}
            />
          </Stack>

          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
            <Chip
              label="All"
              clickable
              color={typeFilter === 'ALL' ? 'primary' : 'default'}
              variant={typeFilter === 'ALL' ? 'filled' : 'outlined'}
              aria-pressed={typeFilter === 'ALL'}
              onClick={() => {
                setTypeFilter('ALL');
                setPage(1);
              }}
            />
            {CREDENTIAL_TYPES.map((typeOption) => {
              const selected = typeFilter === typeOption;
              return (
                <Chip
                  key={typeOption}
                  label={CREDENTIAL_TYPE_META[typeOption].label}
                  clickable
                  color={selected ? 'primary' : 'default'}
                  variant={selected ? 'filled' : 'outlined'}
                  aria-pressed={selected}
                  onClick={() => {
                    setTypeFilter(typeOption);
                    setPage(1);
                  }}
                />
              );
            })}
            {hasActiveFilters && (
              <Button size="small" onClick={handleClearFilters}>
                Clear filters
              </Button>
            )}
          </Stack>
        </Stack>
      </Paper>

      <Box
        role="status"
        aria-live="polite"
        sx={{
          position: 'absolute',
          width: 1,
          height: 1,
          overflow: 'hidden',
          clip: 'rect(0 0 0 0)',
          whiteSpace: 'nowrap',
        }}
      >
        {statusMessage}
      </Box>

      {isLoading ? (
        <Paper variant="outlined" sx={{ p: 2 }}>
          <Stack spacing={1.5} role="status" aria-label="Loading credentials" aria-busy="true">
            <Skeleton variant="rectangular" height={40} />
            <Skeleton variant="rectangular" height={52} />
            <Skeleton variant="rectangular" height={52} />
            <Skeleton variant="rectangular" height={52} />
          </Stack>
        </Paper>
      ) : apiError ? (
        <Alert
          severity="error"
          role="alert"
          action={
            <Button color="inherit" size="small" onClick={() => setReloadTick((t) => t + 1)}>
              Retry
            </Button>
          }
        >
          {apiError}
        </Alert>
      ) : items.length === 0 ? (
        <Paper variant="outlined" sx={{ p: 5, textAlign: 'center' }}>
          <Stack spacing={2} alignItems="center">
            <Typography variant="h6">
              {hasActiveFilters
                ? 'No credentials match your filters'
                : 'Your vault is empty'}
            </Typography>
            <Typography variant="body2" color="text.secondary" maxWidth={420}>
              {hasActiveFilters
                ? 'Try clearing or adjusting your search query, type filter, or tag filter.'
                : 'Store API keys, logins, OAuth2 clients, or key-value bundles with AES-256-GCM encryption.'}
            </Typography>
            {hasActiveFilters ? (
              <Button variant="outlined" onClick={handleClearFilters}>
                Clear filters
              </Button>
            ) : (
              <Button
                variant="contained"
                startIcon={<AddIcon />}
                onClick={handleOpenCreate}
              >
                Create your first credential
              </Button>
            )}
          </Stack>
        </Paper>
      ) : (
        <Stack spacing={2}>
          <TableContainer component={Paper} variant="outlined">
            <Table aria-label="Credentials list">
              <TableHead>
                <TableRow>
                  <TableCell>Name</TableCell>
                  <TableCell>Type</TableCell>
                  <TableCell>Preview</TableCell>
                  <TableCell>Tags</TableCell>
                  <TableCell>Updated</TableCell>
                  <TableCell align="right">Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {items.map((credential) => (
                  <TableRow key={credential.id} hover>
                    <TableCell>
                      <Typography variant="subtitle2">{credential.name}</Typography>
                      {credential.description && (
                        <Typography variant="caption" color="text.secondary">
                          {credential.description}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>
                      <Chip
                        size="small"
                        variant="outlined"
                        label={CREDENTIAL_TYPE_META[credential.type].shortLabel}
                      />
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2" sx={{ fontFamily: 'monospace' }}>
                        {credential.maskedPreview}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                        {credential.tags.map((tag) => (
                          <Chip key={tag} label={tag} size="small" />
                        ))}
                      </Stack>
                    </TableCell>
                    <TableCell>
                      <Typography variant="caption" color="text.secondary">
                        {formatIsoTimestamp(credential.updatedAt)}
                      </Typography>
                    </TableCell>
                    <TableCell align="right">
                      <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                        <Tooltip title="Inspect & reveal">
                          <IconButton
                            size="small"
                            onClick={() => setSelectedCredential(credential)}
                            aria-label={`Inspect ${credential.name}`}
                          >
                            <VisibilityOutlinedIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title="Edit">
                          <IconButton
                            size="small"
                            onClick={() => handleOpenEdit(credential)}
                            aria-label={`Edit ${credential.name}`}
                          >
                            <EditOutlinedIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title="Delete">
                          <IconButton
                            size="small"
                            color="error"
                            onClick={() => setDeletingCredential(credential)}
                            aria-label={`Delete ${credential.name}`}
                          >
                            <DeleteOutlineIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      </Stack>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>

          {pagination.totalPages > 1 && (
            <Stack direction="row" justifyContent="space-between" alignItems="center">
              <Typography variant="caption" color="text.secondary">
                Showing page {pagination.page} of {pagination.totalPages} ({pagination.total}{' '}
                total)
              </Typography>
              <Pagination
                count={pagination.totalPages}
                page={pagination.page}
                onChange={(_, nextPage) => setPage(nextPage)}
                color="primary"
              />
            </Stack>
          )}
        </Stack>
      )}

      <CredentialFormDialog
        open={formOpen}
        credential={editingCredential}
        onClose={() => {
          setFormOpen(false);
          setEditingCredential(null);
        }}
        onSaved={handleSaved}
      />

      <CredentialDetailDrawer
        credential={selectedCredential}
        open={Boolean(selectedCredential)}
        onClose={() => setSelectedCredential(null)}
        onEdit={handleOpenEdit}
        onDeleteRequest={(cred) => setDeletingCredential(cred)}
      />

      <DeleteCredentialDialog
        credential={deletingCredential}
        open={Boolean(deletingCredential)}
        onClose={() => setDeletingCredential(null)}
        onDeleted={handleDeleted}
      />
    </Stack>
  );
}
