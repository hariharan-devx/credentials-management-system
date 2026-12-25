import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControl,
  FormControlLabel,
  FormHelperText,
  IconButton,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import {
  CreateCredentialSchema,
  getPayloadSchemaForType,
  UpdateCredentialMetadataSchema,
  type CreateCredentialRequest,
  type CredentialMetadata,
  type CredentialType,
} from '@vault/shared';
import { useCallback, useEffect, useState, type KeyboardEvent } from 'react';
import {
  Controller,
  useFieldArray,
  useForm,
  type FieldErrors,
  type Resolver,
} from 'react-hook-form';
import { ApiError } from '../api/client';
import { credentialsApi, type UpdateCredentialPayload } from '../api/credentials';
import { CREDENTIAL_TYPE_META, CREDENTIAL_TYPES } from '../utils/credentialLabels';
import { PasswordTextField } from './PasswordTextField';

interface CredentialFormValues {
  type: CredentialType;
  name: string;
  description: string;
  tags: string[];
  rotatePayload: boolean;
  apiKey: string;
  prefix: string;
  username: string;
  password: string;
  url: string;
  clientId: string;
  clientSecret: string;
  tokenUrl: string;
  scopesInput: string;
  kvEntries: Array<{ key: string; value: string }>;
}

function defaultFormValues(credential?: CredentialMetadata | null): CredentialFormValues {
  return {
    type: credential?.type ?? 'API_KEY',
    name: credential?.name ?? '',
    description: credential?.description ?? '',
    tags: credential?.tags ?? [],
    rotatePayload: !credential,
    apiKey: '',
    prefix: '',
    username: '',
    password: '',
    url: '',
    clientId: '',
    clientSecret: '',
    tokenUrl: '',
    scopesInput: '',
    kvEntries: [{ key: '', value: '' }],
  };
}

function buildTypedPayload(values: CredentialFormValues) {
  switch (values.type) {
    case 'API_KEY':
      return {
        apiKey: values.apiKey,
        ...(values.prefix.trim() ? { prefix: values.prefix.trim() } : {}),
      };
    case 'LOGIN':
      return {
        username: values.username,
        password: values.password,
        ...(values.url.trim() ? { url: values.url.trim() } : {}),
      };
    case 'OAUTH2_CLIENT':
      return {
        clientId: values.clientId,
        clientSecret: values.clientSecret,
        tokenUrl: values.tokenUrl,
        scopes: values.scopesInput
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      };
    case 'KV_BUNDLE':
      return {
        entries: values.kvEntries.map((entry) => ({
          key: entry.key,
          value: entry.value,
        })),
      };
  }
}

function mapZodPathToFieldName(path: (string | number)[]): keyof CredentialFormValues | string {
  const joined = path.join('.');
  if (joined === 'name') return 'name';
  if (joined === 'description') return 'description';
  if (joined === 'tags') return 'tags';
  if (joined === 'payload.apiKey' || joined === 'apiKey') return 'apiKey';
  if (joined === 'payload.prefix' || joined === 'prefix') return 'prefix';
  if (joined === 'payload.username' || joined === 'username') return 'username';
  if (joined === 'payload.password' || joined === 'password') return 'password';
  if (joined === 'payload.url' || joined === 'url') return 'url';
  if (joined === 'payload.clientId' || joined === 'clientId') return 'clientId';
  if (joined === 'payload.clientSecret' || joined === 'clientSecret') return 'clientSecret';
  if (joined === 'payload.tokenUrl' || joined === 'tokenUrl') return 'tokenUrl';
  if (joined === 'payload.scopes' || joined === 'scopes') return 'scopesInput';
  if (joined.startsWith('payload.entries.')) {
    return joined.replace('payload.entries.', 'kvEntries.');
  }
  if (joined.startsWith('entries.')) {
    return joined.replace('entries.', 'kvEntries.');
  }
  if (joined === 'payload.entries' || joined === 'entries') {
    return 'kvEntries';
  }
  return joined;
}

function buildFieldErrors(
  issues: Array<{ path: (string | number)[]; message: string }>,
): FieldErrors<CredentialFormValues> {
  const fieldErrors: Record<string, unknown> = {};

  for (const issue of issues) {
    const mapped = mapZodPathToFieldName(issue.path);
    if (mapped === 'kvEntries') {
      fieldErrors.kvEntries = {
        ...(typeof fieldErrors.kvEntries === 'object' && fieldErrors.kvEntries !== null
          ? fieldErrors.kvEntries
          : {}),
        root: { type: 'manual', message: issue.message },
      };
      continue;
    }

    if (mapped === 'kvEntries') {
      const existing = (Array.isArray(fieldErrors.kvEntries)
        ? fieldErrors.kvEntries
        : []) as Array<Record<string, unknown>> & {
        root?: { type: string; message: string };
      };
      existing.root = { type: 'manual', message: issue.message };
      fieldErrors.kvEntries = existing;
      continue;
    }

    if (mapped.startsWith('kvEntries.')) {
      const parts = mapped.split('.');
      const idx = Number(parts[1]);
      const prop = parts[2];
      if (!Number.isNaN(idx) && prop) {
        const list = (Array.isArray(fieldErrors.kvEntries)
          ? fieldErrors.kvEntries
          : []) as Array<Record<string, unknown>> & {
          root?: { type: string; message: string };
        };
        list[idx] = {
          ...(list[idx] ?? {}),
          [prop]: { type: 'manual', message: issue.message },
        };
        fieldErrors.kvEntries = list;
        continue;
      }
    }

    fieldErrors[mapped] = { type: 'manual', message: issue.message };
  }

  return fieldErrors as FieldErrors<CredentialFormValues>;
}

interface CredentialFormDialogProps {
  open: boolean;
  credential: CredentialMetadata | null;
  onClose: () => void;
  onSaved: (credential: CredentialMetadata, mode: 'create' | 'edit') => void;
}

export function CredentialFormDialog({
  open,
  credential,
  onClose,
  onSaved,
}: CredentialFormDialogProps) {
  const isEditMode = Boolean(credential);
  const [tagDraft, setTagDraft] = useState('');
  const [tagError, setTagError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);

  const resolver = useCallback<Resolver<CredentialFormValues>>(
    async (values) => {
      if (!isEditMode) {
        const requestBody = {
          type: values.type,
          name: values.name,
          ...(values.description.trim() ? { description: values.description.trim() } : {}),
          tags: values.tags,
          payload: buildTypedPayload(values),
        };
        const parsed = CreateCredentialSchema.safeParse(requestBody);
        if (!parsed.success) {
          return {
            values: {},
            errors: buildFieldErrors(parsed.error.issues),
          };
        }
        return { values, errors: {} };
      }

      const metadataCandidate = {
        name: values.name,
        description: values.description.trim() ? values.description.trim() : null,
        tags: values.tags,
      };
      const metaParsed = UpdateCredentialMetadataSchema.safeParse(metadataCandidate);
      const issues: Array<{ path: (string | number)[]; message: string }> = [];
      if (!metaParsed.success) {
        issues.push(...metaParsed.error.issues);
      }

      if (values.rotatePayload && credential) {
        const payloadSchema = getPayloadSchemaForType(credential.type);
        const payloadParsed = payloadSchema.safeParse(buildTypedPayload(values));
        if (!payloadParsed.success) {
          issues.push(...payloadParsed.error.issues);
        }
      }

      if (issues.length > 0) {
        return {
          values: {},
          errors: buildFieldErrors(issues),
        };
      }
      return { values, errors: {} };
    },
    [isEditMode, credential],
  );

  const {
    control,
    register,
    handleSubmit,
    watch,
    reset,
    setValue,
    clearErrors,
    formState: { errors, isSubmitting },
  } = useForm<CredentialFormValues>({
    resolver,
    defaultValues: defaultFormValues(credential),
  });

  const { fields, append, remove } = useFieldArray({
    control,
    name: 'kvEntries',
  });

  const selectedType = watch('type');
  const tags = watch('tags');
  const rotatePayload = watch('rotatePayload');

  useEffect(() => {
    if (open) {
      reset(defaultFormValues(credential));
      setTagDraft('');
      setTagError(null);
      setApiError(null);
      clearErrors();
    }
  }, [open, credential, reset, clearErrors]);

  const handleAddTag = () => {
    const trimmed = tagDraft.trim();
    if (!trimmed) return;
    if (trimmed.length > 32) {
      setTagError('Tags must be 32 characters or fewer.');
      return;
    }
    if (tags.length >= 10) {
      setTagError('At most 10 tags are allowed.');
      return;
    }
    if (tags.includes(trimmed)) {
      setTagError('Tag already added.');
      return;
    }
    setTagError(null);
    setValue('tags', [...tags, trimmed], { shouldDirty: true });
    setTagDraft('');
  };

  const handleTagKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleAddTag();
    }
  };

  const onSubmit = async (values: CredentialFormValues) => {
    setApiError(null);

    if (!isEditMode) {
      const requestBody = {
        type: values.type,
        name: values.name,
        ...(values.description.trim() ? { description: values.description.trim() } : {}),
        tags: values.tags,
        payload: buildTypedPayload(values),
      };
      const parsed = CreateCredentialSchema.parse(requestBody) as CreateCredentialRequest;

      try {
        const res = await credentialsApi.create(parsed);
        onSaved(res.credential, 'create');
      } catch (err) {
        if (err instanceof ApiError) {
          setApiError(err.message);
        } else {
          setApiError('Unable to create credential. Please try again.');
        }
      }
      return;
    }

    if (!credential) return;

    const metaParsed = UpdateCredentialMetadataSchema.parse({
      name: values.name,
      description: values.description.trim() ? values.description.trim() : null,
      tags: values.tags,
    });

    const updateBody: UpdateCredentialPayload = { ...metaParsed };
    if (values.rotatePayload) {
      const payloadSchema = getPayloadSchemaForType(credential.type);
      updateBody.payload = payloadSchema.parse(buildTypedPayload(values));
    }

    try {
      const res = await credentialsApi.update(credential.id, updateBody);
      onSaved(res.credential, 'edit');
    } catch (err) {
      if (err instanceof ApiError) {
        setApiError(err.message);
      } else {
        setApiError('Unable to update credential. Please try again.');
      }
    }
  };

  const renderPayloadFields = () => {
    switch (selectedType) {
      case 'API_KEY':
        return (
          <Stack spacing={2}>
            <PasswordTextField
              label="API Key"
              toggleLabelPrefix="API key"
              fullWidth
              required
              error={Boolean(errors.apiKey)}
              helperText={errors.apiKey?.message}
              {...register('apiKey')}
            />
            <TextField
              label="Key Prefix (optional)"
              fullWidth
              placeholder="e.g. sk_live"
              error={Boolean(errors.prefix)}
              helperText={errors.prefix?.message}
              {...register('prefix')}
            />
          </Stack>
        );

      case 'LOGIN':
        return (
          <Stack spacing={2}>
            <TextField
              label="Username"
              fullWidth
              required
              error={Boolean(errors.username)}
              helperText={errors.username?.message}
              {...register('username')}
            />
            <PasswordTextField
              label="Password"
              toggleLabelPrefix="login password"
              fullWidth
              required
              error={Boolean(errors.password)}
              helperText={errors.password?.message}
              {...register('password')}
            />
            <TextField
              label="Login URL (optional)"
              fullWidth
              placeholder="https://example.com/login"
              error={Boolean(errors.url)}
              helperText={errors.url?.message}
              {...register('url')}
            />
          </Stack>
        );

      case 'OAUTH2_CLIENT':
        return (
          <Stack spacing={2}>
            <TextField
              label="Client ID"
              fullWidth
              required
              error={Boolean(errors.clientId)}
              helperText={errors.clientId?.message}
              {...register('clientId')}
            />
            <PasswordTextField
              label="Client Secret"
              toggleLabelPrefix="client secret"
              fullWidth
              required
              error={Boolean(errors.clientSecret)}
              helperText={errors.clientSecret?.message}
              {...register('clientSecret')}
            />
            <TextField
              label="Token URL"
              fullWidth
              required
              placeholder="https://auth.example.com/oauth/token"
              error={Boolean(errors.tokenUrl)}
              helperText={errors.tokenUrl?.message}
              {...register('tokenUrl')}
            />
            <TextField
              label="Scopes (comma-separated, optional)"
              fullWidth
              placeholder="read:users, write:orders"
              error={Boolean(errors.scopesInput)}
              helperText={errors.scopesInput?.message}
              {...register('scopesInput')}
            />
          </Stack>
        );

      case 'KV_BUNDLE':
        return (
          <Stack spacing={1.5}>
            <Stack direction="row" justifyContent="space-between" alignItems="center">
              <Typography variant="subtitle2">Key-Value Pairs</Typography>
              <Button
                type="button"
                size="small"
                startIcon={<AddIcon />}
                onClick={() => append({ key: '', value: '' })}
              >
                Add pair
              </Button>
            </Stack>

            {errors.kvEntries?.root?.message && (
              <Alert severity="error" role="alert">
                {errors.kvEntries.root.message}
              </Alert>
            )}
            {typeof errors.kvEntries?.message === 'string' && (
              <Alert severity="error" role="alert">
                {errors.kvEntries.message}
              </Alert>
            )}

            {fields.map((field, index) => {
              const rowErrors = errors.kvEntries?.[index];
              return (
                <Stack
                  key={field.id}
                  direction={{ xs: 'column', sm: 'row' }}
                  spacing={1}
                  alignItems={{ sm: 'flex-start' }}
                >
                  <TextField
                    label={`Key ${index + 1}`}
                    size="small"
                    fullWidth
                    required
                    error={Boolean(rowErrors?.key)}
                    helperText={rowErrors?.key?.message}
                    {...register(`kvEntries.${index}.key`)}
                  />
                  <TextField
                    label={`Value ${index + 1}`}
                    size="small"
                    fullWidth
                    error={Boolean(rowErrors?.value)}
                    helperText={rowErrors?.value?.message}
                    {...register(`kvEntries.${index}.value`)}
                  />
                  <IconButton
                    type="button"
                    color="error"
                    onClick={() => remove(index)}
                    disabled={fields.length <= 1}
                    aria-label={`Remove pair ${index + 1}`}
                    sx={{ mt: 0.5 }}
                  >
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                </Stack>
              );
            })}
          </Stack>
        );
    }
  };

  return (
    <Dialog
      open={open}
      onClose={isSubmitting ? undefined : onClose}
      aria-labelledby="credential-form-dialog-title"
      maxWidth="sm"
      fullWidth
    >
      <DialogTitle id="credential-form-dialog-title">
        {isEditMode ? `Edit ${credential?.name}` : 'New Credential'}
      </DialogTitle>

      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <DialogContent dividers>
          <Stack spacing={2.5}>
            {apiError && (
              <Alert severity="error" role="alert">
                {apiError}
              </Alert>
            )}

            <FormControl fullWidth disabled={isEditMode}>
              <InputLabel id="credential-type-select-label">Credential Type</InputLabel>
              <Controller
                control={control}
                name="type"
                render={({ field }) => (
                  <Select
                    {...field}
                    labelId="credential-type-select-label"
                    label="Credential Type"
                  >
                    {CREDENTIAL_TYPES.map((typeOption) => (
                      <MenuItem key={typeOption} value={typeOption}>
                        {CREDENTIAL_TYPE_META[typeOption].label}
                      </MenuItem>
                    ))}
                  </Select>
                )}
              />
              {isEditMode && (
                <FormHelperText>Credential type cannot be changed after creation.</FormHelperText>
              )}
            </FormControl>

            <TextField
              label="Name"
              fullWidth
              required
              placeholder="e.g. Stripe Production API"
              error={Boolean(errors.name)}
              helperText={errors.name?.message}
              {...register('name')}
            />

            <TextField
              label="Description (optional)"
              fullWidth
              multiline
              minRows={2}
              error={Boolean(errors.description)}
              helperText={errors.description?.message}
              {...register('description')}
            />

            <Box>
              <Stack direction="row" spacing={1} alignItems="flex-start">
                <TextField
                  label="Add tag"
                  size="small"
                  fullWidth
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  onKeyDown={handleTagKeyDown}
                  error={Boolean(tagError)}
                  helperText={tagError ?? 'Press Enter or click Add (max 10 tags)'}
                />
                <Button type="button" variant="outlined" onClick={handleAddTag} sx={{ mt: 0.25 }}>
                  Add
                </Button>
              </Stack>
              {tags.length > 0 && (
                <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                  {tags.map((tag) => (
                    <Chip
                      key={tag}
                      label={tag}
                      size="small"
                      onDelete={() =>
                        setValue(
                          'tags',
                          tags.filter((t) => t !== tag),
                          { shouldDirty: true },
                        )
                      }
                    />
                  ))}
                </Stack>
              )}
            </Box>

            <Divider />

            {isEditMode && (
              <Controller
                control={control}
                name="rotatePayload"
                render={({ field }) => (
                  <FormControlLabel
                    control={
                      <Checkbox
                        checked={field.value}
                        onChange={(e) => field.onChange(e.target.checked)}
                      />
                    }
                    label="Replace encrypted secret payload"
                  />
                )}
              />
            )}

            {(!isEditMode || rotatePayload) && renderPayloadFields()}
          </Stack>
        </DialogContent>

        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button type="button" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="contained"
            disabled={isSubmitting}
            startIcon={
              isSubmitting ? <CircularProgress size={16} color="inherit" /> : undefined
            }
          >
            {isSubmitting
              ? 'Saving...'
              : isEditMode
                ? 'Save changes'
                : 'Save credential'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
