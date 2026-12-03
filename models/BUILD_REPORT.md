# KeyDog Live2D 模型构建报告

犬种总数: 18；本次构建: 18；成功: 18；失败: 0

## 成功模型

| 犬种 | moc3 大小 | 图层数 | validate --export |
|---|---:|---:|---|
| shiba | 70208 B | 25 | 通过 |
| corgi | 67264 B | 25 | 通过 |
| golden | 73344 B | 25 | 通过 |
| husky | 70784 B | 25 | 通过 |
| bulldog | 68928 B | 25 | 通过 |
| border | 69248 B | 25 | 通过 |
| teddy | 68096 B | 25 | 通过 |
| akita | 70912 B | 25 | 通过 |
| samoyed | 71808 B | 25 | 通过 |
| shepherd | 70784 B | 25 | 通过 |
| beagle | 71744 B | 25 | 通过 |
| dalmatian | 72896 B | 25 | 通过 |
| poodle | 68672 B | 25 | 通过 |
| dachshund | 71488 B | 25 | 通过 |
| chihuahua | 65984 B | 25 | 通过 |
| malamute | 72960 B | 25 | 通过 |
| schnauzer | 65856 B | 25 | 通过 |
| greyhound | 68608 B | 25 | 通过 |

## 参数（所有模型一致，实际导出）

- ParamAngleX
- ParamAngleY
- ParamAngleZ
- ParamBodyAngleZ
- ParamEarL
- ParamEarR
- ParamTail
- ParamEyeLOpen
- ParamEyeROpen
- ParamBlink
- ParamMouthOpenY
- ParamPawL
- ParamPawR
- ParamEyeBallX
- ParamEyeBallY
- ParamBrowLAngle
- ParamBrowRAngle
- ParamLegL
- ParamLegR
- ParamLegFL
- ParamLegFR
- ParamTongue

## 形变验证（Mochi2D evaluate；各参数极端值下 drawable 包围盒最大位移，px）

| 参数 | 最小 | 最大 |
|---|---:|---:|
| ParamAngleX | 10.0 | 10.0 |
| ParamAngleY | 8.0 | 8.0 |
| ParamAngleZ | 30.1 | 47.7 |
| ParamBodyAngleZ | 23.0 | 32.3 |
| ParamEarL | 20.6 | 36.8 |
| ParamEarR | 21.0 | 36.7 |
| ParamTail | 11.4 | 51.2 |
| ParamEyeLOpen | 28.0 | 32.4 |
| ParamEyeROpen | 28.0 | 32.4 |
| ParamBlink | 28.0 | 32.4 |
| ParamMouthOpenY | 14.0 | 14.0 |
| ParamPawL | 18.0 | 18.0 |
| ParamPawR | 18.0 | 18.0 |
| ParamEyeBallX | 5.5 | 5.5 |
| ParamEyeBallY | 4.7 | 4.7 |
| ParamBrowLAngle | 4.7 | 4.7 |
| ParamBrowRAngle | 4.7 | 4.7 |
| ParamLegL | 8.4 | 10.3 |
| ParamLegR | 7.7 | 10.5 |
| ParamLegFL | 12.5 | 12.5 |
| ParamLegFR | 12.5 | 12.5 |
| ParamTongue | 6.4 | 6.4 |

## 失败项

无
