import VisibilityIcon from '@mui/icons-material/Visibility';
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff';
import {
  IconButton,
  InputAdornment,
  TextField,
  type TextFieldProps,
} from '@mui/material';
import { forwardRef, useState } from 'react';

export type PasswordTextFieldProps = Omit<TextFieldProps, 'type'> & {
  toggleLabelPrefix?: string;
};

export const PasswordTextField = forwardRef<HTMLInputElement, PasswordTextFieldProps>(
  function PasswordTextField({ toggleLabelPrefix = 'password', InputProps, ...rest }, ref) {
    const [visible, setVisible] = useState(false);

    return (
      <TextField
        {...rest}
        inputRef={ref}
        type={visible ? 'text' : 'password'}
        InputProps={{
          ...InputProps,
          endAdornment: (
            <InputAdornment position="end">
              <IconButton
                edge="end"
                onClick={() => setVisible((prev) => !prev)}
                aria-label={
                  visible
                    ? `Hide ${toggleLabelPrefix}`
                    : `Show ${toggleLabelPrefix}`
                }
                aria-pressed={visible}
              >
                {visible ? (
                  <VisibilityOffIcon fontSize="small" />
                ) : (
                  <VisibilityIcon fontSize="small" />
                )}
              </IconButton>
            </InputAdornment>
          ),
        }}
      />
    );
  },
);
