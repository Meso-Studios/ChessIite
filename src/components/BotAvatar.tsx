import React, { useState } from 'react';
import type { AvatarKey } from '../chess/types';
import { BOT_AVATAR_URLS } from '../chess/seedData';
import { ChessPiece } from './ChessPieces';

interface BotAvatarProps {
  avatarKey: AvatarKey;
  name: string;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_CLASSES = {
  sm: 'w-9 h-9 rounded-lg',
  md: 'w-12 h-12 rounded-xl',
  lg: 'w-16 h-16 rounded-2xl',
};

export const BotAvatar: React.FC<BotAvatarProps> = ({ avatarKey, name, size = 'md' }) => {
  const [failed, setFailed] = useState(false);
  const src = BOT_AVATAR_URLS[avatarKey];
  const pieceType = avatarKey === 'knight' ? 'n' : avatarKey === 'queen' ? 'q' : 'k';

  return (
    <div
      className={`${SIZE_CLASSES[size]} shrink-0 overflow-hidden border border-white/80 bg-gradient-to-br from-slate-100 to-slate-300 shadow-sm flex items-center justify-center`}
    >
      {!failed && src ? (
        <img
          src={src}
          alt={`${name} sculpted chess avatar`}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <div className="w-3/4 h-3/4">
          <ChessPiece type={pieceType} color="b" />
        </div>
      )}
    </div>
  );
};
