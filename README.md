# Vestroia

![Vestroia: taban çizgisinin üstünde duran üç sütun](brand/banner.jpg)

**Canlı arayüz:** [vestroia.vercel.app](https://vestroia.vercel.app) (Monad test ağı; tUSD ve tMON değeri olmayan test token'larıdır)

**Paranın ne kadarını korumak istediğini seç; gerisini sözleşme yönetsin.** Vestroia, Monad
üzerinde çalışan, saklama yapmayan bir anapara koruma kasasıdır. Dolar yatırırsın, bir taban
(örneğin yatırdığının %90'ı) ve bir çarpan seçersin. Sözleşme, fiyat düşerken riskli varlığı satar,
yükselirken geri alır ve pozisyonun değerini o tabanın üstünde tutmayı hedefler.

> **English summary.** Vestroia is a non-custodial principal-protection vault on Monad. A depositor
> picks a floor (a share of the deposit) and a multiplier; the contract keeps
> `multiplier x (value - floor)` in the risk asset and the rest in a dollar token, and anyone may
> call `rebalance` when a position drifts from that target (CPPI). It is deployed and verified on
> Monad testnet, where a recorded MON crash of 27%, replayed 480 times faster, left the 2x, 3x
> and 4x test positions above their floors and took a 6x position 0.6% under its floor.
> The floor is a target with a documented bound, not a promise: see "Bilinen sınırlar" below.

## Neden var

MON gibi oynak bir varlığı tutan biri, düşüşte ne kadar kaybedeceğini bilmez. Geleneksel finansta
bunun bilinen bir cevabı var: sabit oranlı portföy sigortası (CPPI). Kural basit ama uygulaması
zor, çünkü birinin her pozisyona çok sık bakması ve gerektiğinde hemen işlem yapabilmesi gerekir.
Monad'ın 0,3 saniyelik blokları ve ucuz işlemleri bunu zincir üstünde mümkün kılıyor.

## Nasıl çalışır

Bir pozisyon için, `P` değerleme fiyatı olmak üzere:

```
riskli taraf   E  = MON miktarı x P
değer          V  = dolar bakiyesi + E
yastık         C  = V - taban
hedef          E* = çarpan x C        (en fazla V)
```

- Fiyat düşünce yastık küçülür, hedef küçülür, sözleşme MON satar.
- Fiyat yükselince yastık büyür, sözleşme MON alır.
- Yastık bitince pozisyon tamamen dolara geçer ve tabanında bekler.

Dengelemeyi herkes tetikleyebilir (`rebalance`); pozisyonun parasına sahibinden başkası dokunamaz.
Kasanın sahibi, durdurma düğmesi ya da yükseltme yolu yoktur. Değerleme, tek blokta
oynatılamayan bir ortalama fiyatla (TWAP) yapılır; işlem bu fiyattan en fazla %2 sapabilir.

Ayrıntı: [docs/architecture.md](docs/architecture.md).

## Ölçülen sonuçlar

### Monad test ağında

24 Kasım 2026'da MON sekiz saatte %27 düştü. Bu sekiz saat, kaydedilmiş gerçek fiyatlarla, Monad
test ağındaki havuzda yaklaşık bir dakikaya sıkıştırılarak oynatıldı (480 kat hızlı). Her pozisyon
100 tUSD ile, 90 tabanla açıldı.

| Çarpan | Başlangıç | Bitiş | En düşük değer / taban | Tabanın altında geçen örnek |
| --- | --- | --- | --- | --- |
| 2x | 100 | 94,93 | %105,48 | 0 |
| 3x | 100 | 93,00 | %103,34 | 0 |
| 4x | 100 | 91,56 | %101,73 | 0 |
| Sadece MON tutmak | 100 | 72,97 | | |

Bot 14 işlemde 16 dengeleme yaptı, hiçbiri başarısız olmadı; bir dengeleme, gerekli olduğu bloktan
ortalama 2,63 blok sonra zincire girdi. Ölçüm: `pnpm demo:testnet` (blok 85496484 - 85496716).

### Bot kapalıyken ve en yüksek çarpanda (test ağı)

Aynı senaryo 2x, 4x ve 6x pozisyonlarla, bir kez bot açık, bir kez bot kapalı oynatıldı.

| Çarpan | Bot açık | Bot kapalı |
| --- | --- | --- |
| 2x | 94,94 | 94,56 |
| 4x | 91,74 | 89,12 (tabanın altında) |
| 6x | 89,47 (tabanın altında) | 83,68 (tabanın altında) |

Koruma kuraldan değil, kuralın zamanında uygulanmasından gelir: bot kapalıyken 4x ve 6x tabanın
altına indi.

**6x, bu oynatma hızında sınırın ötesinde.** Sıkıştırılmış senaryonun son bölümünde fiyat 9
saniyede %17 düşüyor ve sözleşmenin fiyat koruması (işlem, ortalama fiyattan en fazla %2 sapabilir)
o sürede satışa izin vermiyor. 6x için belgelenen sınır iki dengeleme arasında %15,87. Pozisyon
tabanının %0,6 altında bitti; sözleşme bunu `FloorBreached` olayıyla bildirdi ve pozisyonu tamamen
dolara geçirdi. 6x ile yapılan üç koşunun birinde pozisyon tabanın üstünde kaldı (90,38), ikisinde
altına indi (89,52 ve 89,47). Gerçek piyasada aynı düşüş yaklaşık bir saat, yani on binden fazla
blok sürdü. Ölçüm: `MULTIPLIERS="2 4 6" pnpm demo:testnet` ve aynısı `KEEPER=off` ile
(blok 85491124 - 85491357 ve 85488465 - 85488698).

### Yerel zincirde (anvil, 0,3 saniyelik bloklar, aynı senaryo)

| Çarpan | Bot açık | Bot kapalı |
| --- | --- | --- |
| 2x | 95,01 | 94,56 |
| 3x | 93,35 | 91,84 |
| 4x | 91,94 | 89,12 (tabanın altında) |
| 6x | 90,24 | 83,68 (tabanın altında) |

Yerel zincirde bir dengeleme, gerekli olduğu bloktan bir blok sonra zincire girer (test ağında
ortalama 2,6 blok); orada 6x pozisyon tabanının %0,27 üstünde kaldı. Ölçüm: `pnpm demo:local` ve
`KEEPER=off pnpm demo:local`; 6x satırı aynı komutların `MULTIPLIERS="2 4 6"` ile çalıştırılmasından.

### Gerçek MON fiyatlarıyla geri test

Bir dakikada bir kontrol, 100 ile başlangıç, taban 90. Parantez içi en düşük değer.

| Dönem | MON | Sadece tutmak | 2x | 4x |
| --- | --- | --- | --- | --- |
| Çöküş, 12 - 26 Kasım 2026 | -%33,61 | 66,19 | 93,88 (92,69) | 90,88 (90,47) |
| 24 Kasım 2026, sekiz saat | -%26,96 | 72,82 | 95,19 (95,18) | 92,56 (92,55) |
| Yatay piyasa, 30 Ocak - 13 Şubat 2026 | +%1,13 | 100,82 | 99,10 (95,27) | 94,43 (91,84) |
| Yükseliş, 28 Mart - 11 Nisan 2026 | +%64,62 | 164,13 | 114,87 (99,42) | 132,99 (98,67) |
| Tüm geçmiş, 24 Kasım 2025 - 5 Aralık 2026 | -%68,61 | 31,30 | 90,16 (90,12) | 90,00 (90,00) |

Korumanın bir bedeli var: yatay piyasada 4x, sadece tutmanın gerisinde kaldı; yükselişte kazancın
yaklaşık yarısını aldı. Veri: Bybit MONUSDT, 541.020 adet bir dakikalık mum. Ayrıntı:
[docs/BACKTEST.md](docs/BACKTEST.md).

## Neden Monad

Kural, iki kontrol arasında fiyatın ne kadar düşebildiğine bağlıdır. 23 - 25 Kasım 2026 işlem
verisinde en büyük düşüş:

| Süre | En büyük düşüş |
| --- | --- |
| 0,3 saniye (bir Monad bloğu) | %1,64 |
| 12 saniye (bir Ethereum bloğu) | %4,05 |
| 1 saat | %18,19 |
| 1 gün | %27,36 |

Aynı iki günde saatte bir kontrol edilen 8x pozisyon tabanının altına indi; her blokta kontrol
edilen inmedi. Her pozisyona saniyede üç kez bakmak ve gerektiğinde işlem yapmak, ancak blokları
hızlı ve işlemleri ucuz bir zincirde karşılanabilir.

## Monad test ağındaki adresler

| Sözleşme | Adres |
| --- | --- |
| Kasa (VestroiaVault) | [`0x15A66366eC4A72B091af0cfeA04e35774307fDB1`](https://testnet.monadvision.com/address/0x15A66366eC4A72B091af0cfeA04e35774307fDB1) |
| Havuz (ConstantProductPool) | [`0x6729a2F9AfcDED9b70c1dEd100f5DF038184DF9d`](https://testnet.monadvision.com/address/0x6729a2F9AfcDED9b70c1dEd100f5DF038184DF9d) |
| tUSD (güvenli varlık) | [`0xbc458E5F8eC517356F6Caa0B08f55ce9f114Ce82`](https://testnet.monadvision.com/address/0xbc458E5F8eC517356F6Caa0B08f55ce9f114Ce82) |
| tMON (riskli varlık) | [`0xf7C65587709f08C27E5bFE11BF3B7e881cF94bc5`](https://testnet.monadvision.com/address/0xf7C65587709f08C27E5bFE11BF3B7e881cF94bc5) |
| Bootstrap | [`0x890c998a05B512900ffC9F984cd41C4F6bff1851`](https://testnet.monadvision.com/address/0x890c998a05B512900ffC9F984cd41C4F6bff1851) |

Beş sözleşmenin kaynak kodu MonadVision ve Monadscan üzerinde doğrulandı. Güncel adresler her
zaman [`contracts/deployments/10143.json`](contracts/deployments/10143.json) dosyasındadır.

## Çalıştırma

Gerekenler: Node.js 24, pnpm 10, Foundry.

```bash
pnpm install
pnpm deps:contracts   # Solidity bağımlılıkları (forge-std, OpenZeppelin), bir kez
pnpm check            # biçim, lint, tip kontrolü ve bütün testler
pnpm demo:local       # bütün sistem yerel zincirde: dağıt, pozisyon aç, çöküşü oynat, raporla
KEEPER=off pnpm demo:local   # aynı piyasa, bot kapalı
pnpm dev:web          # web arayüzü
```

Test ağı için `.env.example` dosyasını `.env` olarak kopyala, tek kullanımlık test anahtarlarını
yaz, sonra:

```bash
pnpm doctor           # RPC, dağıtım, roller ve bakiyeler
pnpm demo:testnet     # aynı senaryo Monad test ağında (test MON harcar)
pnpm backtest         # geri testi kaydedilmiş veriden yeniden üretir
```

## Depo yapısı

| Klasör | İçerik |
| --- | --- |
| `contracts/` | Kasa, CPPI kuralı, TWAP'lı havuz, test tokenları, tek işlemle dağıtım; testler |
| `packages/core/` | Ortak TypeScript: ABI'ler, zincir ayarı, işlem gönderici, kuralın birebir kopyası |
| `services/keeper/` | Dengelemesi gelen pozisyonlar için `rebalanceMany` çağıran bot |
| `services/replayer/` | Havuz fiyatını kaydedilmiş bir senaryoya göre gerçek takaslarla oynatan bot |
| `services/ops/` | `doctor`, pozisyon açma ve kapama, pozisyonları tabanına göre ölçen `watch` |
| `analysis/` | Gerçek MON/USDT verisi, geri test, senaryo dosyaları |
| `web/` | Web arayüzü |
| `docs/` | Mimari, durum ve geri test belgeleri |

## Bilinen sınırlar

- **Taban bir hedeftir.** İki dengeleme arasında fiyat belgelenen sınırdan az düştüğü sürece
  korunur (4x için, sözleşmenin kabul ettiği en yüksek işlem maliyetinde %13,88). Daha büyük bir
  boşlukta pozisyon tabanının altına iner; sözleşme bunu `FloorBreached` olayıyla bildirir.
- **Korumanın bedeli vardır.** Yatay ve oynak piyasada yastık erir; her işlem havuz ücreti öder.
- **Test ağı.** Tokenlar değersiz test tokenlarıdır. Test ağında MON piyasası olmadığı için havuz
  fiyatını, kaydedilmiş gerçek fiyatları oynatan bir operatör belirler.
- **Hızlı düşüş.** Havuz fiyatı ortalama fiyatın %2'den fazla altındayken sözleşme satış yapmaz;
  düşüş yavaşlayana kadar pozisyonun riski azaltılamaz. Gerçek veride bu kadar hızlı bir düşüş yok
  (en kötü blokta %1,64), 480 kat sıkıştırılmış oynatmada var: 6x pozisyon tabanının %0,6 altına
  indi.
- **Derinlik.** Havuzun %2'lik sınır içinde kaldıramayacağı kadar büyük bir işlem birkaç bloğa
  bölünerek yapılır; bu sürede pozisyon hedefinden fazla risk taşır.
- **Denetim yok.** Sözleşmeler bağımsız bir güvenlik denetiminden geçmedi.

Hepsi ve gerekçeleri: [docs/architecture.md](docs/architecture.md#known-limits).

## Belgeler

- [docs/architecture.md](docs/architecture.md): mekanizma, sözleşmeler, servisler, sınırlar
- [docs/STATUS.md](docs/STATUS.md): neyin çalıştığı ve neyin ölçüldüğü
- [docs/BACKTEST.md](docs/BACKTEST.md): geri testin yöntemi ve sonuçları
