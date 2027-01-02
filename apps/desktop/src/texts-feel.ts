import { t } from './texts.ts';

/** Words about sensors that several fingers touch, and about those that have to warm up first. */
export const FEEL = {
  several: t('Birkaçını birden basılı tutmak için Shift ile tıkla ya da parmağını biraz uzun tut. Yeniden dokunursan bırakır.', 'To hold several at once, click with Shift or rest your finger on one a little longer. Touch it again to let go.'),
  lift: t('Hepsini bırak', 'Let go of all'),
  gas: t('Sensör daha ısınıyor, bu yüzden olduğundan fazla gaz gösterir. Kalan süre: {1}', 'The sensor is still warming up, so it shows more gas than there is. Time left: {1}'),
  motion: t('Sensör daha odaya alışıyor, kimse yokken de haber verebilir. Kalan süre: {1}', 'The sensor is still getting used to the room and may report somebody who is not there. Time left: {1}'),
  skip: t('Beklemeyi atla', 'Skip the wait'),
  minutes: t('{1} dk {2} sn', '{1} min {2} s'),
  seconds: t('{1} sn', '{1} s'),
};
