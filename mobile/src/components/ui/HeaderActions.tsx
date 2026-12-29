import { type MenuAction, MenuView } from '@expo/ui/community/menu';
import { Stack } from 'expo-router';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { goBackOr } from '@/lib/navigation';
import { androidHeaderPill, colors, fontWeights, spacing } from '@/theme/tokens';

import { useListPane, usePane } from '@/components/twoPane/paneContext';
import { PaneToolbarItems } from '@/components/twoPane/paneToolbar';

import { Icon, type IconName, icons } from './Icon';
import { useSideInsets } from './ScreenInsets';
import { Spinner } from './Spinner';
import { Text } from './Text';

export interface HeaderMenuItem {
  label: string;
  icon?: IconName;
  onPress: () => void;
  destructive?: boolean;
  disabled?: boolean;
}

export interface HeaderAction {
  /** Spoken by screen readers. Shown as the button's text when there is no `icon`. */
  label: string;
  /** Icon-only button. Without it the button shows `label` (e.g. "Cancel" before iOS 26). */
  icon?: IconName;
  /**
   * For a text button: its icon when iOS shows the bars on the side (iPhone Duo), where only items
   * with an icon can go. Elsewhere the button keeps its text.
   */
  sideIcon?: IconName;
  onPress?: () => void;
  /** Opens a menu of these items (or sections of items) instead of calling `onPress`. */
  menu?: HeaderMenuItem[];
  disabled?: boolean;
  /** Shows a spinner instead of the button and disables it. */
  loading?: boolean;
  /** iOS: `prominent` fills the button with `prominentFill`, for the screen's main action ("Save"). */
  variant?: 'plain' | 'prominent';
}

export interface HeaderActionsProps {
  actions: HeaderAction[];
  placement?: 'left' | 'right';
  /** Give related Material actions a shared surface, like the iOS bar button group. */
  grouped?: boolean;
}

// A function, not a component: Stack.Toolbar.Menu only keeps children that are MenuActions.
const renderIOSMenuItem = (item: HeaderMenuItem) => (
  <Stack.Toolbar.MenuAction
    key={item.label}
    icon={item.icon?.ios}
    destructive={item.destructive}
    disabled={item.disabled}
    onPress={item.onPress}
  >
    {item.label}
  </Stack.Toolbar.MenuAction>
);

const IOSActions: React.FC<HeaderActionsProps> = ({ actions, placement = 'right' }) => {
  const { barsOnSide } = useSideInsets();
  return (
    <Stack.Toolbar placement={placement}>
      {actions.map((item) => {
        const action =
          barsOnSide && !item.icon && item.sideIcon ? { ...item, icon: item.sideIcon } : item;
        if (action.loading) {
          return (
            <Stack.Toolbar.View key={action.label}>
              <View style={styles.iosSpinner}>
                <Spinner />
              </View>
            </Stack.Toolbar.View>
          );
        }

        if (action.menu) {
          return (
            <Stack.Toolbar.Menu
              key={action.label}
              icon={action.icon?.ios}
              title={action.icon ? undefined : action.label}
              accessibilityLabel={action.label}
              disabled={action.disabled}
            >
              {action.menu.map(renderIOSMenuItem)}
            </Stack.Toolbar.Menu>
          );
        }

        return (
          <Stack.Toolbar.Button
            key={action.label}
            icon={action.icon?.ios}
            accessibilityLabel={action.label}
            disabled={action.disabled}
            variant={action.variant}
            // UIKit draws prominent buttons' content white; the deeper fill keeps it readable.
            tintColor={'prominent' === action.variant ? colors.prominentFill : undefined}
            onPress={action.onPress}
            // Text buttons: the confirm action is semibold, like UIKit's `.done` style.
            style={!action.icon && 'prominent' === action.variant ? styles.iosDone : undefined}
          >
            {action.icon ? undefined : action.label}
          </Stack.Toolbar.Button>
        );
      })}
    </Stack.Toolbar>
  );
};

/**
 * A Material top app bar button: a 48dp icon button with a borderless ripple, or a text button
 * when the action has no icon. Without `onPress` it's only the content, for a menu trigger that
 * handles the press itself.
 */
const AndroidButton: React.FC<{ action: HeaderAction; onPress?: () => void }> = ({
  action,
  onPress,
}) => {
  const content = action.loading ? (
    <Spinner />
  ) : action.icon ? (
    <Icon name={action.icon} size={24} color={colors.secondaryLabel} />
  ) : (
    <Text variant="subheadline" weight="medium" color="tint">
      {action.label}
    </Text>
  );
  const style = [
    action.icon ? styles.androidIconButton : styles.androidTextButton,
    action.disabled ? styles.disabled : null,
  ];

  return !onPress ? (
    // The menu around it takes the press; without a label TalkBack finds nothing here.
    <View accessible accessibilityRole="button" accessibilityLabel={action.label} style={style}>
      {content}
    </View>
  ) : (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={action.label}
      accessibilityState={{ disabled: !!action.disabled, busy: !!action.loading }}
      disabled={action.disabled || action.loading}
      onPress={onPress}
      android_ripple={{ color: colors.highlight, borderless: true, radius: 24 }}
      style={style}
    >
      {content}
    </Pressable>
  );
};

const toMenuAction = (item: HeaderMenuItem): MenuAction => ({
  id: item.label,
  title: item.label,
  attributes: { destructive: item.destructive, disabled: item.disabled },
});

const AndroidActions: React.FC<HeaderActionsProps> = ({ actions, grouped }) => (
  <View style={[styles.androidRow, grouped && styles.androidGroup]}>
    {actions.map((action) =>
      action.menu ? (
        <MenuView
          key={action.label}
          actions={action.menu.map(toMenuAction)}
          onPressAction={({ nativeEvent }) =>
            action.menu?.find((item) => item.label === nativeEvent.event)?.onPress()
          }
        >
          <AndroidButton action={action} />
        </MenuView>
      ) : (
        <AndroidButton key={action.label} action={action} onPress={action.onPress} />
      ),
    )}
  </View>
);

/** Android: a back button on a surface of its own, for screens where content runs under the bar. */
export const AndroidHeaderBack = () => {
  const { t } = useTranslation();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('common.back')}
      onPress={() => goBackOr()}
      android_ripple={{ color: colors.highlight, borderless: true, radius: 24 }}
      style={styles.androidBack}
    >
      <Icon name={icons.chevronLeft} size={24} color={colors.tint} />
    </Pressable>
  );
};

/**
 * Buttons in the screen's native header, rendered from the screen itself. iOS gets bar button
 * items (SF Symbols or text, Liquid Glass, native menus); Android gets Material icon or text
 * buttons and a dropdown menu. Keep it to one or two actions; put more in a `menu` (icon
 * `icons.more`), with destructive items in their own section at the end.
 *
 * @example
 * <HeaderActions actions={[{ label: t('share'), icon: icons.share, onPress: share }]} />
 */
export const HeaderActions: React.FC<HeaderActionsProps> = (props) => {
  // With two panes: the right pane's buttons go in the screen's bar, the list's next to its title.
  const pane = usePane();
  const listPane = useListPane();
  const toolbar = (pane ?? listPane)?.toolbar;
  if (toolbar) {
    return (
      <PaneToolbarItems
        toolbar={toolbar}
        placement={props.placement ?? 'right'}
        actions={props.actions}
      />
    );
  }

  if ('ios' === Platform.OS) {
    return <IOSActions {...props} />;
  }

  const render = () => <AndroidActions {...props} />;

  return (
    <Stack.Screen
      options={'left' === props.placement ? { headerLeft: render } : { headerRight: render }}
    />
  );
};

const styles = StyleSheet.create({
  iosSpinner: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iosDone: {
    fontWeight: fontWeights.semibold,
  },
  androidRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  androidGroup: {
    ...androidHeaderPill,
    marginEnd: spacing[2],
  },
  androidBack: {
    ...androidHeaderPill,
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    marginHorizontal: spacing[2],
  },
  androidIconButton: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  androidTextButton: {
    height: 48,
    minWidth: 48,
    paddingHorizontal: spacing[3],
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: {
    opacity: 0.38,
  },
});
