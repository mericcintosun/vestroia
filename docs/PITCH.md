# Vestroia: sunum metni

Üç dakikalık sunum, canlı demo ve soru-cevap hazırlığı. Buradaki her sayı bu depodaki bir komutun
çıktısıdır; kaynağı `docs/STATUS.md` ve `docs/BACKTEST.md` dosyalarında.

## Tek cümle

Vestroia, paranın ne kadarını korumak istediğini senin seçtiğin, fiyat düşerken riskli varlığı
kendiliğinden satarak pozisyonu o tabanın üstünde tutmayı hedefleyen, Monad üzerinde çalışan bir
kasadır.

## Sunumdan önce (sahneye çıkmadan bir dakika önce)

```bash
pnpm doctor                              # 0 hata görmeden başlama
PHASE=prepare scripts/demo-testnet.sh    # eski pozisyonları kapatır, fiyatı başa alır, 2x/3x/4x pozisyon açar
pnpm dev:web                             # arayüz açık, "Canlı izleme" görünür
```

Sahnede, demo anında:

```bash
PHASE=replay scripts/demo-testnet.sh     # bot açık: 8 saatlik çöküş yaklaşık 1 dakikada oynar
```

Yedek: internet ya da test ağı sorun çıkarırsa `pnpm demo:local` aynı senaryoyu yerel zincirde
oynatır. Bir de önceden alınmış ekran kaydı hazır olsun.

## Metin (yaklaşık 3 dakika)

**1. Sorun (20 sn).**
"24 Kasım'da MON sekiz saatte yüzde 27 düştü. Elinde MON tutan biri o sabah ne kadar
kaybedeceğini bilmiyordu. Zarar durdur emri vermek için borsaya, yani emanete ihtiyacı vardı."

**2. Çözüm (30 sn).**
"Vestroia'da tek bir şey seçersin: paranın ne kadarını korumak istediğini. 100 dolar yatırıp
tabanı 90 seçersen, sözleşme tabanın üstünde kalan 10 doları yastık olarak görür ve bunun
çarpanı kadar MON tutar. Fiyat düştükçe MON satar, yükseldikçe geri alır. Bu, geleneksel finansın
onlarca yıldır kullandığı bir kural: sabit oranlı portföy sigortası. Paran hep senin
pozisyonunda durur; kasanın sahibi, durdurma düğmesi ya da yükseltme yolu yoktur."

**3. Canlı demo (80 sn).**
"Şu an Monad test ağındayız. Üç pozisyon açık: 2x, 3x ve 4x; üçü de 100 dolar, taban 90.
Şimdi 24 Kasım'ın gerçek fiyatlarını, sekiz saati bir dakikaya sıkıştırarak oynatıyorum."

(Çöküşü başlat. Ekranda fiyat düşerken satırların yanıp söndüğünü göster.)

"Her yanıp sönme bir dengeleme. Bot her blokta bütün pozisyonlara bakıyor, yani saniyede üç kez.
Fiyat yüzde 27 düştü. Sadece MON tutan 100 doları 73'e indi. Bizim pozisyonlar 95, 93 ve 92'de;
üçü de tabanının üstünde."

"Aynı senaryoyu botu kapatıp oynattığımızda 4x pozisyon 89'a, yani tabanının altına iniyor. Koruma
kuraldan değil, kuralın zamanında uygulanmasından geliyor."

(Ölçülen değerler: 94,93 / 93,00 / 91,56. Canlı koşuda küçük farklar olabilir; ekrandaki sayıyı oku.)

**4. Neden Monad (25 sn).**
"Bu kural, iki kontrol arasında fiyatın ne kadar düşebildiğine bağlı. Aynı günlerin işlem
verisinde en büyük düşüş bir Monad bloğunda yüzde 1,6; bir saatte yüzde 18. Saatte bir kontrol
edilen 8x pozisyon tabanının altına indi; her blokta kontrol edilen inmedi. Her pozisyona
saniyede üç kez bakmak ve gerektiğinde işlem yapmak, ancak blokları hızlı ve işlemleri ucuz bir
zincirde karşılanabilir."

**5. Dürüst sınırlar (15 sn).**
"Taban bir hedef, söz değil: fiyat iki dengeleme arasında belgelediğimiz sınırdan fazla düşerse
taban delinir ve sözleşme bunu kendisi bildirir. Bunu da ölçtük: kasanın izin verdiği en yüksek
çarpan olan 6x, bu sıkıştırılmış oynatmada tabanının yarım puan altında bitti. Korumanın bedeli de
var: yatay piyasada 4x, sadece tutmanın gerisinde kaldı. Hepsi README'de yazıyor."

**6. Ne yaptık (10 sn).**
"Bugün yazıldı: test ağında doğrulanmış sözleşmeler, 400'den fazla test, dengeleme botu, bir
yıllık gerçek veriyle geri test ve bu arayüz."

## Soru-cevap hazırlığı

**Taban kesin mi?**
Hayır. Taban, iki dengeleme arasında fiyat belgelenen sınırdan az düştüğü sürece korunan bir
hedeftir. 4x için bu sınır, sözleşmenin kabul ettiği en yüksek işlem maliyetinde yüzde 13,88;
havuz ücreti kadar maliyette yüzde 20,41. Sınır aşılırsa sözleşme `FloorBreached` olayı yayınlar.

**6x neden tabanının altına indi?**
Sekiz saati bir dakikaya sıkıştırınca düşüşün son bölümü 9 saniyede yüzde 17 oluyor. Sözleşme,
havuz fiyatı ortalama fiyatın yüzde 2'den fazla altındayken satış yapmaz (bu, fiyatı oynatıp
pozisyonu zorla sattırmaya karşı korumadır), yani o 9 saniyede satamadı. 6x'in sınırı iki dengeleme
arasında yüzde 15,87; pozisyon 89,47'de bitti ve sözleşme `FloorBreached` yayınladı. Aynı
pozisyon bot kapalıyken 83,68'e indi. Gerçek piyasada o düşüş yaklaşık bir saat sürdü; kasa o
sürede binlerce kez dengeleme fırsatı bulur. Sahnedeki demo bu yüzden 2x, 3x ve 4x ile.

**Test ağında fiyatı kim belirliyor?**
Biz. Test ağında MON piyasası yok; bir operatör, borsadan indirilmiş gerçek fiyatları havuzda
oynatıyor. Veri gerçek, piyasa test piyasası. Bunu arayüzde ve README'de açıkça yazıyoruz.

**Bot kapanırsa ne olur?**
Para yerinde kalır; `rebalance` çağrısını herkes yapabilir, botun paraya dokunma yetkisi yoktur.
Kimse çağırmazsa pozisyon korunmaz: bunu ölçtük, 4x 89'a ve 6x 84'e indi.

**Neden zincir üstünde, neden bir borsa emri değil?**
Borsa emri emanet ister ve tek bir fiyat seviyesinde her şeyi satar. Burada para kullanıcının
pozisyonunda kalır, kural herkesin okuyabildiği bir sözleşmedir ve satış kademelidir: fiyat geri
dönerse pozisyon tekrar MON alır.

**Biri fiyatı oynatıp pozisyonu zorla sattırabilir mi?**
Değerleme, aynı blok içinde oynatılamayan on blokluk ortalama fiyatla yapılır. İşlem bu fiyattan
en fazla yüzde 2 sapabilir; daha kötü bir fiyatta işlem yapılmaz. Sandviç saldırısının kaybı işlem
başına en fazla yüzde 2 ile sınırlı ve saldırgan için ancak işlem havuz rezervinin yaklaşık binde
üçünden büyükse kârlı; bunların testleri `contracts/test/attack` altında.

**Büyük bir pozisyon havuzu boşaltmaz mı?**
Havuzun yüzde 2'lik sınır içinde kaldıramadığı işlem parçalara bölünür ve birkaç blokta yapılır.
Bu sürede pozisyon hedefinden fazla risk taşır; derinlik gerçek bir sınırdır ve belgelerde yazar.

**Neden ortak havuz ve pay yok?**
Her hesabın kendi pozisyonu var. Böylece bir pozisyonun zararı başkasının tabanına dokunamaz ve
pay fiyatı üzerinden yapılan saldırılar söz konusu olmaz.

**Gelir modeli?**
Bugün yok; sözleşme ücret almıyor. Ana ağ sürümünde dengeleme başına küçük bir ücret ya da
yönetim ücreti düşünülebilir, ama bugünkü teslimde bunu iddia etmiyoruz.

**Sırada ne var?**
Gerçek bir piyasaya bağlanmak (kasa, `ISpotMarket` arayüzünü sağlayan her piyasayla çalışır),
bağımsız güvenlik denetimi ve botu çalıştıranlara teşvik.
