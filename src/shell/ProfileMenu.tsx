import InfoOutlined from '@mui/icons-material/InfoOutlined';
import Logout from '@mui/icons-material/Logout';
import Person from '@mui/icons-material/Person';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import { useId, useState, type MouseEvent } from 'react';
import { useNavigate } from 'react-router';

import { demoOperator } from '../demo/demo';
import { Dialog } from '../components/feedback/Dialog';
import type { Translate } from '../shared/i18n/i18n';

export function ProfileMenu({ username, t, rtl, onSignOut }: { username?: string; t: Translate; rtl: boolean; onSignOut: () => void }) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const id = useId();
  const navigate = useNavigate();

  function open(event: MouseEvent<HTMLButtonElement>) {
    setAnchor(event.currentTarget);
  }

  return (
    <>
      <button type="button" className="avatar" onClick={open} id={id + '-button'}
        aria-label={t('account')} aria-haspopup="menu" aria-expanded={Boolean(anchor)}
        aria-controls={anchor ? id : undefined}>
        {!username && demoOperator.picture && !imageFailed
          ? <img src={demoOperator.picture} alt="" onError={() => setImageFailed(true)} />
          : <span aria-hidden="true">{username ? Array.from(username).slice(0, 2).join('').toUpperCase() : demoOperator.initials}</span>}
      </button>
      <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: rtl ? 'left' : 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: rtl ? 'left' : 'right' }}
        slotProps={{ list: { id, dir: rtl ? 'rtl' : 'ltr', 'aria-labelledby': id + '-button', className: 'profile-menu' } }}>
        <MenuItem onClick={() => { setAnchor(null); void navigate('/profile'); }}><Person />{t('profile')}</MenuItem>
        <MenuItem onClick={() => { setAnchor(null); setAboutOpen(true); }}><InfoOutlined />{t('about')}</MenuItem>
        <MenuItem onClick={() => { setAnchor(null); onSignOut(); }}><Logout />{t('signOut')}</MenuItem>
      </Menu>
      {aboutOpen && <Dialog title={t('about')} onClose={() => setAboutOpen(false)} placement="center" t={t}>
        <p className="account-panel">{t('version')}</p>
      </Dialog>}
    </>
  );
}
