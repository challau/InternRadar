BEGIN;

CREATE TABLE public.india_company_watchlist (
  name text PRIMARY KEY,
  company_type text NOT NULL,
  category text NOT NULL,
  website text NOT NULL UNIQUE,
  company_id bigint UNIQUE REFERENCES public.companies(id)
);
ALTER TABLE public.india_company_watchlist ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.india_company_watchlist FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.india_company_watchlist TO anon, authenticated, service_role;
CREATE POLICY watchlist_read ON public.india_company_watchlist FOR SELECT USING (true);

-- Imported company metadata. A supplied website does not verify an ATS board.
INSERT INTO public.india_company_watchlist(name,company_type,category,website) VALUES
  ('TCS', 'Indian', 'IT Services', 'https://tcs.com'),
  ('Infosys', 'Indian', 'IT Services', 'https://infosys.com'),
  ('Wipro', 'Indian', 'IT Services', 'https://wipro.com'),
  ('HCLTech', 'Indian', 'IT Services', 'https://hcltech.com'),
  ('Tech Mahindra', 'Indian', 'IT Services', 'https://techmahindra.com'),
  ('LTIMindtree', 'Indian', 'IT Services', 'https://ltimindtree.com'),
  ('Mphasis', 'Indian', 'IT Services', 'https://mphasis.com'),
  ('Persistent Systems', 'Indian', 'IT Services', 'https://persistent.com'),
  ('Coforge', 'Indian', 'IT Services', 'https://coforge.com'),
  ('L&T Technology Services', 'Indian', 'IT Services', 'https://ltts.com'),
  ('Tata Elxsi', 'Indian', 'IT Services', 'https://tataelxsi.com'),
  ('KPIT', 'Indian', 'IT Services', 'https://kpit.com'),
  ('Cyient', 'Indian', 'IT Services', 'https://cyient.com'),
  ('Zensar', 'Indian', 'IT Services', 'https://zensar.com'),
  ('Sonata Software', 'Indian', 'IT Services', 'https://sonata-software.com'),
  ('Birlasoft', 'Indian', 'IT Services', 'https://birlasoft.com'),
  ('Happiest Minds', 'Indian', 'IT Services', 'https://happiestminds.com'),
  ('Hexaware', 'Indian', 'IT Services', 'https://hexaware.com'),
  ('Newgen Software', 'Indian', 'IT Services', 'https://newgensoft.com'),
  ('Intellect Design Arena', 'Indian', 'IT Services', 'https://intellectdesign.com'),
  ('Nagarro', 'Indian', 'IT Services', 'https://nagarro.com'),
  ('Mastek', 'Indian', 'IT Services', 'https://mastek.com'),
  ('Infogain', 'Indian', 'IT Services', 'https://infogain.com'),
  ('GlobalLogic', 'Indian', 'IT Services', 'https://globallogic.com'),
  ('Quess Corp', 'Indian', 'IT Services', 'https://quesscorp.com'),
  ('Sasken', 'Indian', 'IT Services', 'https://sasken.com'),
  ('Datamatics', 'Indian', 'IT Services', 'https://datamatics.com'),
  ('R Systems', 'Indian', 'IT Services', 'https://rsystems.com'),
  ('ThoughtWorks', 'Indian', 'IT Services', 'https://thoughtworks.com'),
  ('Publicis Sapient', 'Indian', 'IT Services', 'https://publicissapient.com'),
  ('Zoho', 'Indian', 'SaaS & Software', 'https://zoho.com'),
  ('Freshworks', 'Indian', 'SaaS & Software', 'https://freshworks.com'),
  ('Postman', 'Indian', 'SaaS & Software', 'https://postman.com'),
  ('BrowserStack', 'Indian', 'SaaS & Software', 'https://browserstack.com'),
  ('Chargebee', 'Indian', 'SaaS & Software', 'https://chargebee.com'),
  ('Druva', 'Indian', 'SaaS & Software', 'https://druva.com'),
  ('Icertis', 'Indian', 'SaaS & Software', 'https://icertis.com'),
  ('MoEngage', 'Indian', 'SaaS & Software', 'https://moengage.com'),
  ('CleverTap', 'Indian', 'SaaS & Software', 'https://clevertap.com'),
  ('WebEngage', 'Indian', 'SaaS & Software', 'https://webengage.com'),
  ('Whatfix', 'Indian', 'SaaS & Software', 'https://whatfix.com'),
  ('Hasura', 'Indian', 'SaaS & Software', 'https://hasura.io'),
  ('Innovaccer', 'Indian', 'SaaS & Software', 'https://innovaccer.com'),
  ('HighRadius', 'Indian', 'SaaS & Software', 'https://highradius.com'),
  ('Zenoti', 'Indian', 'SaaS & Software', 'https://zenoti.com'),
  ('Darwinbox', 'Indian', 'SaaS & Software', 'https://darwinbox.com'),
  ('Keka', 'Indian', 'SaaS & Software', 'https://keka.com'),
  ('greytHR', 'Indian', 'SaaS & Software', 'https://greythr.com'),
  ('LeadSquared', 'Indian', 'SaaS & Software', 'https://leadsquared.com'),
  ('Exotel', 'Indian', 'SaaS & Software', 'https://exotel.com'),
  ('Gupshup', 'Indian', 'SaaS & Software', 'https://gupshup.io'),
  ('Yellow.ai', 'Indian', 'SaaS & Software', 'https://yellow.ai'),
  ('Haptik', 'Indian', 'SaaS & Software', 'https://haptik.ai'),
  ('Uniphore', 'Indian', 'SaaS & Software', 'https://uniphore.com'),
  ('Observe.AI', 'Indian', 'SaaS & Software', 'https://observe.ai'),
  ('Mindtickle', 'Indian', 'SaaS & Software', 'https://mindtickle.com'),
  ('Capillary Technologies', 'Indian', 'SaaS & Software', 'https://capillarytech.com'),
  ('Wingify', 'Indian', 'SaaS & Software', 'https://wingify.com'),
  ('Kissflow', 'Indian', 'SaaS & Software', 'https://kissflow.com'),
  ('Appsmith', 'Indian', 'SaaS & Software', 'https://appsmith.com'),
  ('ToolJet', 'Indian', 'SaaS & Software', 'https://tooljet.com'),
  ('SigNoz', 'Indian', 'SaaS & Software', 'https://signoz.io'),
  ('DevRev', 'Indian', 'SaaS & Software', 'https://devrev.ai'),
  ('Fractal', 'Indian', 'SaaS & Software', 'https://fractal.ai'),
  ('Tredence', 'Indian', 'SaaS & Software', 'https://tredence.com'),
  ('Mu Sigma', 'Indian', 'SaaS & Software', 'https://mu-sigma.com'),
  ('LatentView', 'Indian', 'SaaS & Software', 'https://latentview.com'),
  ('Tiger Analytics', 'Indian', 'SaaS & Software', 'https://tigeranalytics.com'),
  ('Sigmoid', 'Indian', 'SaaS & Software', 'https://sigmoid.com'),
  ('Amagi', 'Indian', 'SaaS & Software', 'https://amagi.com'),
  ('Rocketlane', 'Indian', 'SaaS & Software', 'https://rocketlane.com'),
  ('SuperOps', 'Indian', 'SaaS & Software', 'https://superops.com'),
  ('Sprinto', 'Indian', 'SaaS & Software', 'https://sprinto.com'),
  ('Atomicwork', 'Indian', 'SaaS & Software', 'https://atomicwork.com'),
  ('HackerEarth', 'Indian', 'SaaS & Software', 'https://hackerearth.com'),
  ('Sarvam AI', 'Indian', 'AI & DeepTech', 'https://sarvam.ai'),
  ('Krutrim', 'Indian', 'AI & DeepTech', 'https://olakrutrim.com'),
  ('Qure.ai', 'Indian', 'AI & DeepTech', 'https://qure.ai'),
  ('SigTuple', 'Indian', 'AI & DeepTech', 'https://sigtuple.com'),
  ('Niramai', 'Indian', 'AI & DeepTech', 'https://niramai.com'),
  ('Mad Street Den', 'Indian', 'AI & DeepTech', 'https://madstreetden.com'),
  ('Gnani.ai', 'Indian', 'AI & DeepTech', 'https://gnani.ai'),
  ('Skyroot Aerospace', 'Indian', 'AI & DeepTech', 'https://skyroot.in'),
  ('Agnikul Cosmos', 'Indian', 'AI & DeepTech', 'https://agnikul.in'),
  ('Pixxel', 'Indian', 'AI & DeepTech', 'https://pixxel.space'),
  ('GalaxEye', 'Indian', 'AI & DeepTech', 'https://galaxeye.space'),
  ('ideaForge', 'Indian', 'AI & DeepTech', 'https://ideaforgetech.com'),
  ('Detect Technologies', 'Indian', 'AI & DeepTech', 'https://detecttechnologies.com'),
  ('GreyOrange', 'Indian', 'AI & DeepTech', 'https://greyorange.com'),
  ('Addverb', 'Indian', 'AI & DeepTech', 'https://addverb.com'),
  ('Razorpay', 'Indian', 'Fintech', 'https://razorpay.com'),
  ('PhonePe', 'Indian', 'Fintech', 'https://phonepe.com'),
  ('Paytm', 'Indian', 'Fintech', 'https://paytm.com'),
  ('CRED', 'Indian', 'Fintech', 'https://cred.club'),
  ('Groww', 'Indian', 'Fintech', 'https://groww.in'),
  ('Zerodha', 'Indian', 'Fintech', 'https://zerodha.com'),
  ('Upstox', 'Indian', 'Fintech', 'https://upstox.com'),
  ('Angel One', 'Indian', 'Fintech', 'https://angelone.in'),
  ('Pine Labs', 'Indian', 'Fintech', 'https://pinelabs.com'),
  ('BharatPe', 'Indian', 'Fintech', 'https://bharatpe.com'),
  ('Cashfree', 'Indian', 'Fintech', 'https://cashfree.com'),
  ('PayU', 'Indian', 'Fintech', 'https://payu.in'),
  ('Juspay', 'Indian', 'Fintech', 'https://juspay.in'),
  ('Setu', 'Indian', 'Fintech', 'https://setu.co'),
  ('M2P Fintech', 'Indian', 'Fintech', 'https://m2pfintech.com'),
  ('Zeta', 'Indian', 'Fintech', 'https://zeta.tech'),
  ('slice', 'Indian', 'Fintech', 'https://sliceit.com'),
  ('Jupiter', 'Indian', 'Fintech', 'https://jupiter.money'),
  ('Fi Money', 'Indian', 'Fintech', 'https://fi.money'),
  ('Navi', 'Indian', 'Fintech', 'https://navi.com'),
  ('KreditBee', 'Indian', 'Fintech', 'https://kreditbee.in'),
  ('Lendingkart', 'Indian', 'Fintech', 'https://lendingkart.com'),
  ('MobiKwik', 'Indian', 'Fintech', 'https://mobikwik.com'),
  ('Policybazaar', 'Indian', 'Fintech', 'https://policybazaar.com'),
  ('Acko', 'Indian', 'Fintech', 'https://acko.com'),
  ('Digit Insurance', 'Indian', 'Fintech', 'https://godigit.com'),
  ('smallcase', 'Indian', 'Fintech', 'https://smallcase.com'),
  ('INDmoney', 'Indian', 'Fintech', 'https://indmoney.com'),
  ('CoinDCX', 'Indian', 'Fintech', 'https://coindcx.com'),
  ('CoinSwitch', 'Indian', 'Fintech', 'https://coinswitch.co'),
  ('Perfios', 'Indian', 'Fintech', 'https://perfios.com'),
  ('Signzy', 'Indian', 'Fintech', 'https://signzy.com'),
  ('OneCard', 'Indian', 'Fintech', 'https://getonecard.app'),
  ('Flipkart', 'Indian', 'E-commerce & Consumer', 'https://flipkart.com'),
  ('Myntra', 'Indian', 'E-commerce & Consumer', 'https://myntra.com'),
  ('Meesho', 'Indian', 'E-commerce & Consumer', 'https://meesho.com'),
  ('Swiggy', 'Indian', 'E-commerce & Consumer', 'https://swiggy.com'),
  ('Eternal (Zomato)', 'Indian', 'E-commerce & Consumer', 'https://eternal.com'),
  ('Zepto', 'Indian', 'E-commerce & Consumer', 'https://zeptonow.com'),
  ('BigBasket', 'Indian', 'E-commerce & Consumer', 'https://bigbasket.com'),
  ('Nykaa', 'Indian', 'E-commerce & Consumer', 'https://nykaa.com'),
  ('AJIO', 'Indian', 'E-commerce & Consumer', 'https://ajio.com'),
  ('Snapdeal', 'Indian', 'E-commerce & Consumer', 'https://snapdeal.com'),
  ('FirstCry', 'Indian', 'E-commerce & Consumer', 'https://firstcry.com'),
  ('Lenskart', 'Indian', 'E-commerce & Consumer', 'https://lenskart.com'),
  ('Purplle', 'Indian', 'E-commerce & Consumer', 'https://purplle.com'),
  ('Urban Company', 'Indian', 'E-commerce & Consumer', 'https://urbancompany.com'),
  ('NoBroker', 'Indian', 'E-commerce & Consumer', 'https://nobroker.in'),
  ('Housing.com', 'Indian', 'E-commerce & Consumer', 'https://housing.com'),
  ('MakeMyTrip', 'Indian', 'E-commerce & Consumer', 'https://makemytrip.com'),
  ('ixigo', 'Indian', 'E-commerce & Consumer', 'https://ixigo.com'),
  ('Cleartrip', 'Indian', 'E-commerce & Consumer', 'https://cleartrip.com'),
  ('EaseMyTrip', 'Indian', 'E-commerce & Consumer', 'https://easemytrip.com'),
  ('OYO', 'Indian', 'E-commerce & Consumer', 'https://oyorooms.com'),
  ('redBus', 'Indian', 'E-commerce & Consumer', 'https://redbus.in'),
  ('BookMyShow', 'Indian', 'E-commerce & Consumer', 'https://bookmyshow.com'),
  ('Info Edge (Naukri)', 'Indian', 'E-commerce & Consumer', 'https://infoedge.in'),
  ('IndiaMART', 'Indian', 'E-commerce & Consumer', 'https://indiamart.com'),
  ('Udaan', 'Indian', 'E-commerce & Consumer', 'https://udaan.com'),
  ('OfBusiness', 'Indian', 'E-commerce & Consumer', 'https://ofbusiness.com'),
  ('Zetwerk', 'Indian', 'E-commerce & Consumer', 'https://zetwerk.com'),
  ('Moglix', 'Indian', 'E-commerce & Consumer', 'https://moglix.com'),
  ('Licious', 'Indian', 'E-commerce & Consumer', 'https://licious.in'),
  ('Cars24', 'Indian', 'E-commerce & Consumer', 'https://cars24.com'),
  ('Spinny', 'Indian', 'E-commerce & Consumer', 'https://spinny.com'),
  ('CarDekho', 'Indian', 'E-commerce & Consumer', 'https://cardekho.com'),
  ('Pepperfry', 'Indian', 'E-commerce & Consumer', 'https://pepperfry.com'),
  ('boAt', 'Indian', 'E-commerce & Consumer', 'https://boat-lifestyle.com'),
  ('Mamaearth (Honasa)', 'Indian', 'E-commerce & Consumer', 'https://honasa.in'),
  ('Ola', 'Indian', 'Mobility & Logistics', 'https://olacabs.com'),
  ('Ola Electric', 'Indian', 'Mobility & Logistics', 'https://olaelectric.com'),
  ('Ather Energy', 'Indian', 'Mobility & Logistics', 'https://atherenergy.com'),
  ('Rapido', 'Indian', 'Mobility & Logistics', 'https://rapido.bike'),
  ('Namma Yatri', 'Indian', 'Mobility & Logistics', 'https://nammayatri.in'),
  ('Delhivery', 'Indian', 'Mobility & Logistics', 'https://delhivery.com'),
  ('Shadowfax', 'Indian', 'Mobility & Logistics', 'https://shadowfax.in'),
  ('Xpressbees', 'Indian', 'Mobility & Logistics', 'https://xpressbees.com'),
  ('Ecom Express', 'Indian', 'Mobility & Logistics', 'https://ecomexpress.in'),
  ('Porter', 'Indian', 'Mobility & Logistics', 'https://porter.in'),
  ('BlackBuck', 'Indian', 'Mobility & Logistics', 'https://blackbuck.com'),
  ('Shiprocket', 'Indian', 'Mobility & Logistics', 'https://shiprocket.in'),
  ('Locus', 'Indian', 'Mobility & Logistics', 'https://locus.sh'),
  ('FarEye', 'Indian', 'Mobility & Logistics', 'https://fareye.com'),
  ('Yulu', 'Indian', 'Mobility & Logistics', 'https://yulu.bike'),
  ('Ultraviolette', 'Indian', 'Mobility & Logistics', 'https://ultraviolette.com'),
  ('PhysicsWallah', 'Indian', 'EdTech, Media & Gaming', 'https://pw.live'),
  ('Unacademy', 'Indian', 'EdTech, Media & Gaming', 'https://unacademy.com'),
  ('upGrad', 'Indian', 'EdTech, Media & Gaming', 'https://upgrad.com'),
  ('Scaler', 'Indian', 'EdTech, Media & Gaming', 'https://scaler.com'),
  ('GeeksforGeeks', 'Indian', 'EdTech, Media & Gaming', 'https://geeksforgeeks.org'),
  ('Coding Ninjas', 'Indian', 'EdTech, Media & Gaming', 'https://codingninjas.com'),
  ('Newton School', 'Indian', 'EdTech, Media & Gaming', 'https://newtonschool.co'),
  ('Simplilearn', 'Indian', 'EdTech, Media & Gaming', 'https://simplilearn.com'),
  ('Great Learning', 'Indian', 'EdTech, Media & Gaming', 'https://mygreatlearning.com'),
  ('Vedantu', 'Indian', 'EdTech, Media & Gaming', 'https://vedantu.com'),
  ('Eruditus', 'Indian', 'EdTech, Media & Gaming', 'https://eruditus.com'),
  ('LeapScholar', 'Indian', 'EdTech, Media & Gaming', 'https://leapscholar.com'),
  ('Internshala', 'Indian', 'EdTech, Media & Gaming', 'https://internshala.com'),
  ('Unstop', 'Indian', 'EdTech, Media & Gaming', 'https://unstop.com'),
  ('ShareChat', 'Indian', 'EdTech, Media & Gaming', 'https://sharechat.com'),
  ('Dailyhunt', 'Indian', 'EdTech, Media & Gaming', 'https://dailyhunt.in'),
  ('InMobi', 'Indian', 'EdTech, Media & Gaming', 'https://inmobi.com'),
  ('Glance', 'Indian', 'EdTech, Media & Gaming', 'https://glance.com'),
  ('JioStar', 'Indian', 'EdTech, Media & Gaming', 'https://jiostar.com'),
  ('Zee Entertainment', 'Indian', 'EdTech, Media & Gaming', 'https://zee.com'),
  ('Pocket FM', 'Indian', 'EdTech, Media & Gaming', 'https://pocketfm.com'),
  ('Kuku FM', 'Indian', 'EdTech, Media & Gaming', 'https://kukufm.com'),
  ('Dream11', 'Indian', 'EdTech, Media & Gaming', 'https://dream11.com'),
  ('Games24x7', 'Indian', 'EdTech, Media & Gaming', 'https://games24x7.com'),
  ('MPL', 'Indian', 'EdTech, Media & Gaming', 'https://mpl.live'),
  ('Nazara', 'Indian', 'EdTech, Media & Gaming', 'https://nazara.com'),
  ('Practo', 'Indian', 'HealthTech & AgriTech', 'https://practo.com'),
  ('PharmEasy', 'Indian', 'HealthTech & AgriTech', 'https://pharmeasy.in'),
  ('Tata 1mg', 'Indian', 'HealthTech & AgriTech', 'https://1mg.com'),
  ('Apollo 24|7', 'Indian', 'HealthTech & AgriTech', 'https://apollo247.com'),
  ('Cult.fit', 'Indian', 'HealthTech & AgriTech', 'https://cult.fit'),
  ('HealthifyMe', 'Indian', 'HealthTech & AgriTech', 'https://healthifyme.com'),
  ('MediBuddy', 'Indian', 'HealthTech & AgriTech', 'https://medibuddy.in'),
  ('Pristyn Care', 'Indian', 'HealthTech & AgriTech', 'https://pristyncare.com'),
  ('DeHaat', 'Indian', 'HealthTech & AgriTech', 'https://agrevolution.in'),
  ('Ninjacart', 'Indian', 'HealthTech & AgriTech', 'https://ninjacart.com'),
  ('CropIn', 'Indian', 'HealthTech & AgriTech', 'https://cropin.com'),
  ('AgroStar', 'Indian', 'HealthTech & AgriTech', 'https://agrostar.in'),
  ('Reliance Industries', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://ril.com'),
  ('Jio', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://jio.com'),
  ('Airtel', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://airtel.in'),
  ('Vodafone Idea', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://myvi.in'),
  ('Tata Communications', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://tatacommunications.com'),
  ('Tata Motors', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://tatamotors.com'),
  ('Tata Steel', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://tatasteel.com'),
  ('Tata Power', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://tatapower.com'),
  ('Tata Digital', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://tatadigital.com'),
  ('Titan', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://titancompany.in'),
  ('Larsen & Toubro', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://larsentoubro.com'),
  ('Mahindra', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://mahindra.com'),
  ('Maruti Suzuki', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://marutisuzuki.com'),
  ('Hero MotoCorp', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://heromotocorp.com'),
  ('Bajaj Auto', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://bajajauto.com'),
  ('TVS Motor', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://tvsmotor.com'),
  ('Ashok Leyland', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://ashokleyland.com'),
  ('Adani Group', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://adani.com'),
  ('Aditya Birla Group', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://adityabirla.com'),
  ('JSW', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://jsw.in'),
  ('Vedanta', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://vedantalimited.com'),
  ('Hindalco', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://hindalco.com'),
  ('Godrej', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://godrej.com'),
  ('ITC', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://itcportal.com'),
  ('Asian Paints', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://asianpaints.com'),
  ('Havells', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://havells.com'),
  ('Siemens India', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://siemens.co.in'),
  ('Bosch India', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://bosch.in'),
  ('Sterlite Technologies', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://stl.tech'),
  ('HFCL', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://hfcl.com'),
  ('Tejas Networks', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://tejasnetworks.com'),
  ('Dixon', 'Indian', 'Telecom, Conglomerates & Manufacturing', 'https://dixoninfo.com'),
  ('Sun Pharma', 'Indian', 'Pharma & FMCG', 'https://sunpharma.com'),
  ('Dr. Reddy''s', 'Indian', 'Pharma & FMCG', 'https://drreddys.com'),
  ('Cipla', 'Indian', 'Pharma & FMCG', 'https://cipla.com'),
  ('Biocon', 'Indian', 'Pharma & FMCG', 'https://biocon.com'),
  ('Lupin', 'Indian', 'Pharma & FMCG', 'https://lupin.com'),
  ('Aurobindo Pharma', 'Indian', 'Pharma & FMCG', 'https://aurobindo.com'),
  ('Zydus', 'Indian', 'Pharma & FMCG', 'https://zyduslife.com'),
  ('Dabur', 'Indian', 'Pharma & FMCG', 'https://dabur.com'),
  ('Marico', 'Indian', 'Pharma & FMCG', 'https://marico.com'),
  ('Britannia', 'Indian', 'Pharma & FMCG', 'https://britannia.co.in'),
  ('Amul', 'Indian', 'Pharma & FMCG', 'https://amul.com'),
  ('HDFC Bank', 'Indian', 'Banking & Finance', 'https://hdfcbank.com'),
  ('ICICI Bank', 'Indian', 'Banking & Finance', 'https://icicibank.com'),
  ('State Bank of India', 'Indian', 'Banking & Finance', 'https://sbi.co.in'),
  ('Axis Bank', 'Indian', 'Banking & Finance', 'https://axisbank.com'),
  ('Kotak Mahindra Bank', 'Indian', 'Banking & Finance', 'https://kotak.com'),
  ('IndusInd Bank', 'Indian', 'Banking & Finance', 'https://indusind.com'),
  ('Yes Bank', 'Indian', 'Banking & Finance', 'https://yesbank.in'),
  ('IDFC FIRST Bank', 'Indian', 'Banking & Finance', 'https://idfcfirstbank.com'),
  ('Federal Bank', 'Indian', 'Banking & Finance', 'https://federalbank.co.in'),
  ('Bajaj Finserv', 'Indian', 'Banking & Finance', 'https://bajajfinserv.in'),
  ('NSE', 'Indian', 'Banking & Finance', 'https://nseindia.com'),
  ('BSE', 'Indian', 'Banking & Finance', 'https://bseindia.com'),
  ('NPCI', 'Indian', 'Banking & Finance', 'https://npci.org.in'),
  ('CRISIL', 'Indian', 'Banking & Finance', 'https://crisil.com'),
  ('ISRO', 'Indian', 'PSU & Government', 'https://isro.gov.in'),
  ('DRDO', 'Indian', 'PSU & Government', 'https://drdo.gov.in'),
  ('BARC', 'Indian', 'PSU & Government', 'https://barc.gov.in'),
  ('C-DAC', 'Indian', 'PSU & Government', 'https://cdac.in'),
  ('NIC', 'Indian', 'PSU & Government', 'https://nic.in'),
  ('RBI', 'Indian', 'PSU & Government', 'https://rbi.org.in'),
  ('HAL', 'Indian', 'PSU & Government', 'https://hal-india.co.in'),
  ('BEL', 'Indian', 'PSU & Government', 'https://bel-india.in'),
  ('BHEL', 'Indian', 'PSU & Government', 'https://bhel.com'),
  ('ONGC', 'Indian', 'PSU & Government', 'https://ongcindia.com'),
  ('IOCL', 'Indian', 'PSU & Government', 'https://iocl.com'),
  ('BPCL', 'Indian', 'PSU & Government', 'https://bharatpetroleum.in'),
  ('HPCL', 'Indian', 'PSU & Government', 'https://hindustanpetroleum.com'),
  ('NTPC', 'Indian', 'PSU & Government', 'https://ntpc.co.in'),
  ('GAIL', 'Indian', 'PSU & Government', 'https://gailonline.com'),
  ('Power Grid', 'Indian', 'PSU & Government', 'https://powergrid.in'),
  ('Coal India', 'Indian', 'PSU & Government', 'https://coalindia.in'),
  ('SAIL', 'Indian', 'PSU & Government', 'https://sail.co.in'),
  ('NITI Aayog', 'Indian', 'PSU & Government', 'https://niti.gov.in'),
  ('Google', 'MNC with India presence', 'Big Tech & Software', 'https://google.com'),
  ('Microsoft', 'MNC with India presence', 'Big Tech & Software', 'https://microsoft.com'),
  ('Amazon', 'MNC with India presence', 'Big Tech & Software', 'https://amazon.jobs'),
  ('Apple', 'MNC with India presence', 'Big Tech & Software', 'https://apple.com'),
  ('Meta', 'MNC with India presence', 'Big Tech & Software', 'https://metacareers.com'),
  ('Netflix', 'MNC with India presence', 'Big Tech & Software', 'https://netflix.com'),
  ('Adobe', 'MNC with India presence', 'Big Tech & Software', 'https://adobe.com'),
  ('Salesforce', 'MNC with India presence', 'Big Tech & Software', 'https://salesforce.com'),
  ('Oracle', 'MNC with India presence', 'Big Tech & Software', 'https://oracle.com'),
  ('SAP', 'MNC with India presence', 'Big Tech & Software', 'https://sap.com'),
  ('IBM', 'MNC with India presence', 'Big Tech & Software', 'https://ibm.com'),
  ('ServiceNow', 'MNC with India presence', 'Big Tech & Software', 'https://servicenow.com'),
  ('Atlassian', 'MNC with India presence', 'Big Tech & Software', 'https://atlassian.com'),
  ('Intuit', 'MNC with India presence', 'Big Tech & Software', 'https://intuit.com'),
  ('Uber', 'MNC with India presence', 'Big Tech & Software', 'https://uber.com'),
  ('LinkedIn', 'MNC with India presence', 'Big Tech & Software', 'https://linkedin.com'),
  ('Walmart Global Tech', 'MNC with India presence', 'Big Tech & Software', 'https://walmart.com'),
  ('Flexera', 'MNC with India presence', 'Big Tech & Software', 'https://flexera.com'),
  ('Autodesk', 'MNC with India presence', 'Big Tech & Software', 'https://autodesk.com'),
  ('Nutanix', 'MNC with India presence', 'Big Tech & Software', 'https://nutanix.com'),
  ('VMware (Broadcom)', 'MNC with India presence', 'Big Tech & Software', 'https://broadcom.com'),
  ('Cisco', 'MNC with India presence', 'Big Tech & Software', 'https://cisco.com'),
  ('Dell Technologies', 'MNC with India presence', 'Big Tech & Software', 'https://dell.com'),
  ('HPE', 'MNC with India presence', 'Big Tech & Software', 'https://hpe.com'),
  ('HP', 'MNC with India presence', 'Big Tech & Software', 'https://hp.com'),
  ('NetApp', 'MNC with India presence', 'Big Tech & Software', 'https://netapp.com'),
  ('Pure Storage', 'MNC with India presence', 'Big Tech & Software', 'https://purestorage.com'),
  ('Rubrik', 'MNC with India presence', 'Big Tech & Software', 'https://rubrik.com'),
  ('Cohesity', 'MNC with India presence', 'Big Tech & Software', 'https://cohesity.com'),
  ('Snowflake', 'MNC with India presence', 'Big Tech & Software', 'https://snowflake.com'),
  ('Databricks', 'MNC with India presence', 'Big Tech & Software', 'https://databricks.com'),
  ('MongoDB', 'MNC with India presence', 'Big Tech & Software', 'https://mongodb.com'),
  ('Elastic', 'MNC with India presence', 'Big Tech & Software', 'https://elastic.co'),
  ('Confluent', 'MNC with India presence', 'Big Tech & Software', 'https://confluent.io'),
  ('Twilio', 'MNC with India presence', 'Big Tech & Software', 'https://twilio.com'),
  ('Okta', 'MNC with India presence', 'Big Tech & Software', 'https://okta.com'),
  ('Cloudflare', 'MNC with India presence', 'Big Tech & Software', 'https://cloudflare.com'),
  ('Akamai', 'MNC with India presence', 'Big Tech & Software', 'https://akamai.com'),
  ('Red Hat', 'MNC with India presence', 'Big Tech & Software', 'https://redhat.com'),
  ('GitHub', 'MNC with India presence', 'Big Tech & Software', 'https://github.com'),
  ('GitLab', 'MNC with India presence', 'Big Tech & Software', 'https://gitlab.com'),
  ('Stripe', 'MNC with India presence', 'Big Tech & Software', 'https://stripe.com'),
  ('PayPal', 'MNC with India presence', 'Big Tech & Software', 'https://paypal.com'),
  ('eBay', 'MNC with India presence', 'Big Tech & Software', 'https://ebay.com'),
  ('Expedia', 'MNC with India presence', 'Big Tech & Software', 'https://expediagroup.com'),
  ('Booking Holdings', 'MNC with India presence', 'Big Tech & Software', 'https://bookingholdings.com'),
  ('Agoda', 'MNC with India presence', 'Big Tech & Software', 'https://agoda.com'),
  ('Airbnb', 'MNC with India presence', 'Big Tech & Software', 'https://airbnb.com'),
  ('Sprinklr', 'MNC with India presence', 'Big Tech & Software', 'https://sprinklr.com'),
  ('ThoughtSpot', 'MNC with India presence', 'Big Tech & Software', 'https://thoughtspot.com'),
  ('Workday', 'MNC with India presence', 'Big Tech & Software', 'https://workday.com'),
  ('Zscaler', 'MNC with India presence', 'Big Tech & Software', 'https://zscaler.com'),
  ('Palo Alto Networks', 'MNC with India presence', 'Big Tech & Software', 'https://paloaltonetworks.com'),
  ('CrowdStrike', 'MNC with India presence', 'Big Tech & Software', 'https://crowdstrike.com'),
  ('Fortinet', 'MNC with India presence', 'Big Tech & Software', 'https://fortinet.com'),
  ('Check Point', 'MNC with India presence', 'Big Tech & Software', 'https://checkpoint.com'),
  ('Arista Networks', 'MNC with India presence', 'Big Tech & Software', 'https://arista.com'),
  ('Juniper (HPE)', 'MNC with India presence', 'Big Tech & Software', 'https://juniper.net'),
  ('F5', 'MNC with India presence', 'Big Tech & Software', 'https://f5.com'),
  ('Citrix', 'MNC with India presence', 'Big Tech & Software', 'https://citrix.com'),
  ('BMC', 'MNC with India presence', 'Big Tech & Software', 'https://bmc.com'),
  ('OpenText', 'MNC with India presence', 'Big Tech & Software', 'https://opentext.com'),
  ('PTC', 'MNC with India presence', 'Big Tech & Software', 'https://ptc.com'),
  ('Teradata', 'MNC with India presence', 'Big Tech & Software', 'https://teradata.com'),
  ('Informatica', 'MNC with India presence', 'Big Tech & Software', 'https://informatica.com'),
  ('Commvault', 'MNC with India presence', 'Big Tech & Software', 'https://commvault.com'),
  ('Veritas', 'MNC with India presence', 'Big Tech & Software', 'https://veritas.com'),
  ('MathWorks', 'MNC with India presence', 'Big Tech & Software', 'https://mathworks.com'),
  ('Dassault Systemes', 'MNC with India presence', 'Big Tech & Software', 'https://3ds.com'),
  ('Zoom', 'MNC with India presence', 'Big Tech & Software', 'https://zoom.com'),
  ('Samsung R&D India', 'MNC with India presence', 'Big Tech & Software', 'https://samsung.com'),
  ('Sony India', 'MNC with India presence', 'Big Tech & Software', 'https://sony.co.in'),
  ('LG Soft India', 'MNC with India presence', 'Big Tech & Software', 'https://lgsoftindia.com'),
  ('NVIDIA', 'MNC with India presence', 'Semiconductor & Hardware', 'https://nvidia.com'),
  ('Intel', 'MNC with India presence', 'Semiconductor & Hardware', 'https://intel.com'),
  ('AMD', 'MNC with India presence', 'Semiconductor & Hardware', 'https://amd.com'),
  ('Qualcomm', 'MNC with India presence', 'Semiconductor & Hardware', 'https://qualcomm.com'),
  ('Texas Instruments', 'MNC with India presence', 'Semiconductor & Hardware', 'https://ti.com'),
  ('Micron', 'MNC with India presence', 'Semiconductor & Hardware', 'https://micron.com'),
  ('MediaTek', 'MNC with India presence', 'Semiconductor & Hardware', 'https://mediatek.com'),
  ('Arm', 'MNC with India presence', 'Semiconductor & Hardware', 'https://arm.com'),
  ('Synopsys', 'MNC with India presence', 'Semiconductor & Hardware', 'https://synopsys.com'),
  ('Cadence', 'MNC with India presence', 'Semiconductor & Hardware', 'https://cadence.com'),
  ('NXP', 'MNC with India presence', 'Semiconductor & Hardware', 'https://nxp.com'),
  ('STMicroelectronics', 'MNC with India presence', 'Semiconductor & Hardware', 'https://st.com'),
  ('Infineon', 'MNC with India presence', 'Semiconductor & Hardware', 'https://infineon.com'),
  ('Analog Devices', 'MNC with India presence', 'Semiconductor & Hardware', 'https://analog.com'),
  ('Applied Materials', 'MNC with India presence', 'Semiconductor & Hardware', 'https://appliedmaterials.com'),
  ('Lam Research', 'MNC with India presence', 'Semiconductor & Hardware', 'https://lamresearch.com'),
  ('KLA', 'MNC with India presence', 'Semiconductor & Hardware', 'https://kla.com'),
  ('Marvell', 'MNC with India presence', 'Semiconductor & Hardware', 'https://marvell.com'),
  ('Western Digital', 'MNC with India presence', 'Semiconductor & Hardware', 'https://westerndigital.com'),
  ('Seagate', 'MNC with India presence', 'Semiconductor & Hardware', 'https://seagate.com'),
  ('Keysight', 'MNC with India presence', 'Semiconductor & Hardware', 'https://keysight.com'),
  ('Renesas', 'MNC with India presence', 'Semiconductor & Hardware', 'https://renesas.com'),
  ('Goldman Sachs', 'MNC with India presence', 'Finance, Trading & Payments', 'https://goldmansachs.com'),
  ('JPMorgan Chase', 'MNC with India presence', 'Finance, Trading & Payments', 'https://jpmorganchase.com'),
  ('Morgan Stanley', 'MNC with India presence', 'Finance, Trading & Payments', 'https://morganstanley.com'),
  ('Citi', 'MNC with India presence', 'Finance, Trading & Payments', 'https://citigroup.com'),
  ('Bank of America', 'MNC with India presence', 'Finance, Trading & Payments', 'https://bankofamerica.com'),
  ('Wells Fargo', 'MNC with India presence', 'Finance, Trading & Payments', 'https://wellsfargo.com'),
  ('Barclays', 'MNC with India presence', 'Finance, Trading & Payments', 'https://barclays.com'),
  ('Deutsche Bank', 'MNC with India presence', 'Finance, Trading & Payments', 'https://db.com'),
  ('HSBC', 'MNC with India presence', 'Finance, Trading & Payments', 'https://hsbc.com'),
  ('Standard Chartered', 'MNC with India presence', 'Finance, Trading & Payments', 'https://sc.com'),
  ('UBS', 'MNC with India presence', 'Finance, Trading & Payments', 'https://ubs.com'),
  ('BNP Paribas', 'MNC with India presence', 'Finance, Trading & Payments', 'https://bnpparibas.com'),
  ('Societe Generale', 'MNC with India presence', 'Finance, Trading & Payments', 'https://societegenerale.com'),
  ('NatWest Group', 'MNC with India presence', 'Finance, Trading & Payments', 'https://natwestgroup.com'),
  ('DBS', 'MNC with India presence', 'Finance, Trading & Payments', 'https://dbs.com'),
  ('American Express', 'MNC with India presence', 'Finance, Trading & Payments', 'https://americanexpress.com'),
  ('Visa', 'MNC with India presence', 'Finance, Trading & Payments', 'https://visa.com'),
  ('Mastercard', 'MNC with India presence', 'Finance, Trading & Payments', 'https://mastercard.com'),
  ('Fidelity Investments', 'MNC with India presence', 'Finance, Trading & Payments', 'https://fidelity.com'),
  ('BlackRock', 'MNC with India presence', 'Finance, Trading & Payments', 'https://blackrock.com'),
  ('State Street', 'MNC with India presence', 'Finance, Trading & Payments', 'https://statestreet.com'),
  ('Northern Trust', 'MNC with India presence', 'Finance, Trading & Payments', 'https://northerntrust.com'),
  ('BNY', 'MNC with India presence', 'Finance, Trading & Payments', 'https://bny.com'),
  ('Nomura', 'MNC with India presence', 'Finance, Trading & Payments', 'https://nomura.com'),
  ('D. E. Shaw', 'MNC with India presence', 'Finance, Trading & Payments', 'https://deshawindia.com'),
  ('Tower Research', 'MNC with India presence', 'Finance, Trading & Payments', 'https://tower-research.com'),
  ('Graviton', 'MNC with India presence', 'Finance, Trading & Payments', 'https://gravitontrading.com'),
  ('Quadeye', 'MNC with India presence', 'Finance, Trading & Payments', 'https://quadeye.com'),
  ('AlphaGrep', 'MNC with India presence', 'Finance, Trading & Payments', 'https://alpha-grep.com'),
  ('Optiver', 'MNC with India presence', 'Finance, Trading & Payments', 'https://optiver.com'),
  ('WorldQuant', 'MNC with India presence', 'Finance, Trading & Payments', 'https://worldquant.com'),
  ('Arcesium', 'MNC with India presence', 'Finance, Trading & Payments', 'https://arcesium.com'),
  ('Morningstar', 'MNC with India presence', 'Finance, Trading & Payments', 'https://morningstar.com'),
  ('S&P Global', 'MNC with India presence', 'Finance, Trading & Payments', 'https://spglobal.com'),
  ('Moody''s', 'MNC with India presence', 'Finance, Trading & Payments', 'https://moodys.com'),
  ('MSCI', 'MNC with India presence', 'Finance, Trading & Payments', 'https://msci.com'),
  ('FactSet', 'MNC with India presence', 'Finance, Trading & Payments', 'https://factset.com'),
  ('LSEG', 'MNC with India presence', 'Finance, Trading & Payments', 'https://lseg.com'),
  ('Bloomberg', 'MNC with India presence', 'Finance, Trading & Payments', 'https://bloomberg.com'),
  ('Fiserv', 'MNC with India presence', 'Finance, Trading & Payments', 'https://fiserv.com'),
  ('FIS', 'MNC with India presence', 'Finance, Trading & Payments', 'https://fisglobal.com'),
  ('Broadridge', 'MNC with India presence', 'Finance, Trading & Payments', 'https://broadridge.com'),
  ('Accenture', 'MNC with India presence', 'Consulting & IT Services', 'https://accenture.com'),
  ('Capgemini', 'MNC with India presence', 'Consulting & IT Services', 'https://capgemini.com'),
  ('Cognizant', 'MNC with India presence', 'Consulting & IT Services', 'https://cognizant.com'),
  ('Deloitte', 'MNC with India presence', 'Consulting & IT Services', 'https://deloitte.com'),
  ('PwC', 'MNC with India presence', 'Consulting & IT Services', 'https://pwc.com'),
  ('EY', 'MNC with India presence', 'Consulting & IT Services', 'https://ey.com'),
  ('KPMG', 'MNC with India presence', 'Consulting & IT Services', 'https://kpmg.com'),
  ('McKinsey', 'MNC with India presence', 'Consulting & IT Services', 'https://mckinsey.com'),
  ('BCG', 'MNC with India presence', 'Consulting & IT Services', 'https://bcg.com'),
  ('Bain', 'MNC with India presence', 'Consulting & IT Services', 'https://bain.com'),
  ('ZS', 'MNC with India presence', 'Consulting & IT Services', 'https://zs.com'),
  ('Gartner', 'MNC with India presence', 'Consulting & IT Services', 'https://gartner.com'),
  ('DXC Technology', 'MNC with India presence', 'Consulting & IT Services', 'https://dxc.com'),
  ('NTT DATA', 'MNC with India presence', 'Consulting & IT Services', 'https://nttdata.com'),
  ('Genpact', 'MNC with India presence', 'Consulting & IT Services', 'https://genpact.com'),
  ('EXL', 'MNC with India presence', 'Consulting & IT Services', 'https://exlservice.com'),
  ('WNS', 'MNC with India presence', 'Consulting & IT Services', 'https://wns.com'),
  ('EPAM', 'MNC with India presence', 'Consulting & IT Services', 'https://epam.com'),
  ('Virtusa', 'MNC with India presence', 'Consulting & IT Services', 'https://virtusa.com'),
  ('CGI', 'MNC with India presence', 'Consulting & IT Services', 'https://cgi.com'),
  ('UST', 'MNC with India presence', 'Consulting & IT Services', 'https://ust.com'),
  ('Atos', 'MNC with India presence', 'Consulting & IT Services', 'https://atos.net'),
  ('Fujitsu', 'MNC with India presence', 'Consulting & IT Services', 'https://fujitsu.com'),
  ('Kyndryl', 'MNC with India presence', 'Consulting & IT Services', 'https://kyndryl.com'),
  ('Mercedes-Benz R&D India', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://mbrdi.co.in'),
  ('Continental', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://continental.com'),
  ('ZF', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://zf.com'),
  ('General Motors', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://gm.com'),
  ('Ford', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://ford.com'),
  ('Hyundai', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://hyundai.com'),
  ('Toyota', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://toyota.com'),
  ('Renault Nissan Tech', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://rntbci.com'),
  ('Volvo Group', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://volvogroup.com'),
  ('Caterpillar', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://caterpillar.com'),
  ('John Deere', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://deere.com'),
  ('GE Aerospace', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://geaerospace.com'),
  ('GE Vernova', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://gevernova.com'),
  ('Honeywell', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://honeywell.com'),
  ('Schneider Electric', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://se.com'),
  ('ABB', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://abb.com'),
  ('Philips', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://philips.com'),
  ('Siemens Healthineers', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://siemens-healthineers.com'),
  ('Airbus', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://airbus.com'),
  ('Boeing', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://boeing.com'),
  ('Rolls-Royce', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://rolls-royce.com'),
  ('Collins Aerospace (RTX)', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://rtx.com'),
  ('Shell', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://shell.com'),
  ('bp', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://bp.com'),
  ('ExxonMobil', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://exxonmobil.com'),
  ('Unilever (HUL)', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://hul.co.in'),
  ('Procter & Gamble', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://pg.com'),
  ('Nestle India', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://nestle.in'),
  ('PepsiCo', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://pepsico.com'),
  ('Target', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://target.com'),
  ('Lowe''s', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://lowes.com'),
  ('Tesco', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://tesco.com'),
  ('Ericsson', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://ericsson.com'),
  ('Nokia', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://nokia.com'),
  ('Optum (UnitedHealth)', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://optum.com'),
  ('Novartis', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://novartis.com'),
  ('AstraZeneca', 'MNC with India presence', 'Engineering, Auto, Retail & Other', 'https://astrazeneca.com');

-- Reserve exact names before resolving aliases by their unique website.
UPDATE public.india_company_watchlist w SET company_id = (
  SELECT c.id FROM public.companies c WHERE lower(trim(c.name)) = lower(w.name)
  ORDER BY EXISTS (SELECT 1 FROM public.company_sources s WHERE s.company_id=c.id) DESC, c.id LIMIT 1
);
WITH domains AS (
  SELECT c.id, lower(regexp_replace(split_part(split_part(c.website,'://',2),'/',1),'^www[.]','','i')) AS host
  FROM public.companies c WHERE c.website IS NOT NULL
), unique_domains AS (
  SELECT min(id) AS id, host FROM domains GROUP BY host HAVING count(*)=1
)
UPDATE public.india_company_watchlist w SET company_id=d.id FROM unique_domains d
WHERE w.company_id IS NULL AND d.host=lower(regexp_replace(split_part(split_part(w.website,'://',2),'/',1),'^www[.]','','i'))
  AND NOT EXISTS (SELECT 1 FROM public.india_company_watchlist existing WHERE existing.company_id=d.id);
INSERT INTO public.companies(name,website)
SELECT name,website FROM public.india_company_watchlist WHERE company_id IS NULL;
UPDATE public.india_company_watchlist w SET company_id=c.id FROM public.companies c
WHERE w.company_id IS NULL AND c.name=w.name;
ALTER TABLE public.india_company_watchlist ALTER COLUMN company_id SET NOT NULL;
UPDATE public.companies c SET website=w.website FROM public.india_company_watchlist w
WHERE c.id=w.company_id AND c.official_verified_at IS NULL AND c.website IS DISTINCT FROM w.website;

CREATE POLICY watchlist_company_scope ON public.companies AS RESTRICTIVE FOR SELECT TO anon,authenticated
  USING (id IN (SELECT company_id FROM public.india_company_watchlist));
CREATE POLICY watchlist_job_scope ON public.jobs AS RESTRICTIVE FOR SELECT TO anon,authenticated
  USING (company_id IN (SELECT company_id FROM public.india_company_watchlist));

CREATE FUNCTION public.enforce_watchlist_source() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM public.india_company_watchlist WHERE company_id=NEW.company_id) THEN
    NEW.monitoring_enabled := false;
    NEW.next_sync_at := NULL;
    NEW.lease_token := NULL;
    NEW.lease_expires_at := NULL;
  ELSE
    NEW.poll_interval_minutes := 60;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER india_source_scope BEFORE INSERT OR UPDATE ON public.company_sources
  FOR EACH ROW EXECUTE FUNCTION public.enforce_watchlist_source();
UPDATE public.company_sources SET monitoring_enabled = company_id IN (SELECT company_id FROM public.india_company_watchlist),
  next_sync_at=now();

CREATE FUNCTION public.enforce_watchlist_discovery() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM public.india_company_watchlist WHERE company_id=NEW.company_id) THEN
    NEW.status := 'needs_review';
    NEW.next_attempt_at := 'infinity';
    NEW.lease_token := NULL;
    NEW.lease_until := NULL;
    NEW.message := 'Outside the active India company watchlist.';
  ELSIF TG_OP='UPDATE' AND OLD.status='running' AND NEW.status <> 'running' THEN
    NEW.next_attempt_at := now() + interval '1 hour';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER india_discovery_scope BEFORE INSERT OR UPDATE ON public.company_discovery_requests
  FOR EACH ROW EXECUTE FUNCTION public.enforce_watchlist_discovery();
UPDATE public.company_discovery_requests SET next_attempt_at='infinity'
  WHERE company_id IS NULL OR company_id NOT IN (SELECT company_id FROM public.india_company_watchlist);
INSERT INTO public.company_discovery_requests AS request (search_name,lookup_key,company_id,priority,status,next_attempt_at)
SELECT c.name, lower(trim(regexp_replace(normalize(c.name,NFKC),'[[:space:]]+',' ','g'))),c.id,10,'queued',now()
FROM public.companies c JOIN public.india_company_watchlist w ON w.company_id=c.id
WHERE NOT EXISTS (SELECT FROM public.company_sources s WHERE s.company_id=c.id AND s.monitoring_enabled)
ON CONFLICT (lookup_key) DO UPDATE SET company_id=excluded.company_id,status='queued',priority=10,attempts=0,
  next_attempt_at=now(),lease_until=NULL,lease_token=NULL,message=NULL;

CREATE FUNCTION public.requeue_watchlist_checks() RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
  UPDATE public.company_discovery_requests d SET status='queued', attempts=0
  WHERE d.status IN ('failed','needs_review','unsupported','verified') AND d.next_attempt_at<=now()
    AND d.company_id IN (SELECT company_id FROM public.india_company_watchlist)
    AND NOT EXISTS (SELECT FROM public.company_sources s WHERE s.company_id=d.company_id AND s.monitoring_enabled);
$$;
REVOKE ALL ON FUNCTION public.requeue_watchlist_checks() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.requeue_watchlist_checks() TO service_role;

CREATE OR REPLACE FUNCTION public.claim_radar_sources(
  p_now timestamptz, p_source_id bigint, p_lease_token uuid, p_limit integer
)
RETURNS SETOF public.company_sources
LANGUAGE sql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
  WITH due AS (
    SELECT source.id
    FROM public.company_sources AS source
    WHERE source.company_id IN (SELECT company_id FROM public.india_company_watchlist)
      AND p_lease_token IS NOT NULL
      AND (source.lease_expires_at IS NULL OR source.lease_expires_at <= p_now)
      AND (source.retry_not_before_at IS NULL OR source.retry_not_before_at <= p_now)
      AND (
        (p_source_id IS NULL AND source.monitoring_enabled AND source.next_sync_at <= p_now)
        OR (p_source_id = source.id AND (
          source.last_checked_at IS NULL OR source.last_checked_at <= p_now - interval '30 seconds'
        ))
      )
    ORDER BY source.next_sync_at NULLS FIRST, source.id
    LIMIT least(greatest(coalesce(p_limit, 1), 1), 4)
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.company_sources AS source
  SET lease_token = p_lease_token, lease_expires_at = p_now + interval '5 minutes'
  FROM due
  WHERE source.id = due.id
  RETURNING source.*;
$function$;

COMMIT;
