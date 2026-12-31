import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { qrCode } from '~/utils/qrCode';

import { Sheet, Text } from '@/components/ui';
import { colors, radii, spacing } from '@/theme/tokens';

import { getInviteLink } from './invite';

const CODE_SIZE = 256;

/** The group's invite link as a QR code, for people in the same room. */
export const InviteQrSheet: React.FC<{
  group: { name: string; publicId: string };
  visible: boolean;
  onClose: () => void;
}> = ({ group, visible, onClose }) => {
  const { t } = useTranslation();
  const { size, path } = useMemo(() => qrCode(getInviteLink(group.publicId)), [group.publicId]);

  return (
    <Sheet visible={visible} onClose={onClose} title={t('groups.scan_to_join')}>
      <View style={styles.content}>
        <View
          style={styles.code}
          accessible
          accessibilityRole="image"
          accessibilityLabel={t('groups.scan_to_join')}
        >
          <Svg width={CODE_SIZE} height={CODE_SIZE} viewBox={`0 0 ${size} ${size}`}>
            <Path d={path} fill={colors.black} />
          </Svg>
        </View>
        <View style={styles.text}>
          <Text variant="headline" align="center" numberOfLines={2}>
            {group.name}
          </Text>
          <Text variant="subheadline" color="secondaryLabel" align="center">
            {t('groups.qr_hint')}
          </Text>
        </View>
      </View>
    </Sheet>
  );
};

const styles = StyleSheet.create({
  content: {
    alignItems: 'center',
    gap: spacing[4],
  },
  code: {
    borderRadius: radii.lg,
    borderCurve: 'continuous',
    overflow: 'hidden',
    backgroundColor: colors.white,
  },
  text: {
    maxWidth: 320,
    gap: spacing[1],
  },
});
