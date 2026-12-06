## Ajuda de Certificados

### Certificado HTTP

Um certificado validado por HTTP significa que os servidores do Certbot irão
tentar aceder aos teus domínios via HTTP (não HTTPS!) e, se a ligação for bem-sucedida,
emitirão o certificado.

Para este método, é necessário ter um *Proxy Host* criado para o(s) teu(s) domínio(s),
acessível via HTTP e a apontar para esta instalação do Nginx. Depois de o certificado ser
emitido, podes modificar o *Proxy Host* para também utilizar esse certificado em ligações HTTPS.
No entanto, o *Proxy Host* deve continuar configurado para acesso HTTP para que a renovação
funcione corretamente.

Este processo **não** suporta domínios wildcard.

### Certificado DNS

Um certificado validado por DNS requer que uses um plugin de fornecedor DNS (*DNS Provider*).
Este fornecedor será usado para criar registos temporários no teu domínio, que serão consultados
pelo Certbot para confirmar que és o proprietário. Se tudo correr bem, o certificado será emitido.

Não é necessário ter um *Proxy Host* criado antes de pedir este tipo de certificado.
Também não é necessário que o *Proxy Host* tenha acesso HTTP configurado.

Este processo **suporta** domínios wildcard.

#### Credenciais DNS guardadas

As credenciais do teu fornecedor DNS (*DNS Provider*) são guardadas separadamente do certificado, no
separador *Credenciais DNS* da página Certificados. Depois, um certificado apenas escolhe uma das
credenciais guardadas, por isso vários certificados podem partilhá-las.

Os segredos são guardados cifrados e nunca voltam a ser mostrados. Ao editar uma credencial, deixa
um segredo vazio para manter o valor guardado. A chave usada na cifragem é o ficheiro
`/data/npmpro/secret.key` (ou a variável `SECRET_KEY`); faz cópia de segurança dele juntamente com a base de dados, caso contrário
as credenciais guardadas não poderão ser lidas após um restauro.

Os fornecedores sem formulário usam a caixa de texto INI, onde colas o conteúdo do
ficheiro de credenciais desse fornecedor.

**Testar** na janela da credencial verifica a chave antes de guardar, tanto para uma credencial nova como para uma guardada. Apenas lê do provedor; nada é armazenado antes de premir Guardar, e a nota "Testado ..., ainda não guardado" aparece para uma credencial nova ou alterada, enquanto uma credencial guardada sem alterações mostra apenas a hora do teste. Os provedores sem chamada de leitura não podem ser testados.

#### Domínios

Uma credencial lista os domínios (zonas DNS) que gere, como `example.com`. O separador **Domínios** da página Certificados lista os domínios de todas as tuas credenciais.

O campo **Nomes de Domínio** sugere os domínios das suas credenciais DNS e os nomes que hosts e certificados já usam (os nomes de um stream vêm do seu certificado). Continua a ser possível escrever qualquer outro nome: `Adicionar <nome>` aparece primeiro e Enter adiciona o que escreveu.

Com o desafio DNS, a janela sugere a credencial DNS cujos domínios cobrem todos os nomes e indica o motivo. Pode alterá-la a qualquer momento, e uma credencial escolhida por si é mantida.

**Carregar domínios** no campo **Domínios** da janela da credencial lista os domínios do provedor numa só chamada. Marque os que esta credencial gere; digitar um nome continua a funcionar. Um domínio de outra credencial não pode ser escolhido, e são mostrados no máximo 100 domínios de cada vez (digite parte do nome para encontrar os restantes). O texto digitado para procurar é só um filtro: prima Enter para o adicionar como nome. Uma gravação adiciona no máximo 100 domínios novos; guarde e depois adicione os restantes (os domínios que a credencial já tem não contam).

**Adicionar domínios** no separador **Domínios** pergunta a que credencial vão os domínios e abre a janela dessa credencial; já não existe uma janela separada.

### Certificado Personalizado

Usa esta opção para carregar o teu próprio Certificado TLS, fornecido pela
tua Autoridade Certificadora.

### Autoridade de certificação

Um certificado pedido a um servidor ACME é emitido pela CA escolhida na sua janela: a CA da instância (marcada como «predefinida») ou outra CA que um administrador adicionou em Definições, Certificados e TLS, em **Outras CA**. A lista mostra a CA de cada certificado na coluna **CA**. **Reemitir**, no menu do certificado, pede-o de novo a outra CA com o mesmo nome; se falhar, o certificado atual mantém-se. **Editar** num certificado ACME altera os seus nomes de domínio: o certificado é pedido de novo na mesma entrada, a janela avisa sobre os nomes que ainda são usados por hosts e uma falha não altera nada.
